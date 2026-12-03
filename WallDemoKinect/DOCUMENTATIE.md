# Data Web · Architect@Work — Electron Applicatie & Watchdog Documentatie

## Kinect v2 (versie 1.1)

De demo werkt nu ook met de **Kinect v2 (Xbox One)**: tot **6 personen tegelijk, 12 handen**. De muis en de
MediaPipe-camera blijven gewoon werken als terugvaloptie.

**Hoe het werkt**
- `kinect-bridge/` is een klein Windows-programma (`KinectBridge.exe`). Het leest de Kinect (skelet met 25 gewrichten,
  handen open/dicht/lasso, leunen, gezicht, geluidsrichting, vloer, silhouet) en stuurt alles via een lokale
  WebSocket (`ws://127.0.0.1:8181`).
- De app (`main.js`) start de bridge vanzelf op Windows, verbindt ermee en herstart hem als hij wegvalt.
- De demo (`kinect.js` + `index.html`) maakt van elke opgestoken hand een "hand" in de deeltjeswolk.

**In de demo**

| Gebaar of toets | Wat er gebeurt |
| :--- | :--- |
| Hand opsteken (boven de heup) | De hand roert de wolk. Hangende handen tellen niet mee, zodat voorbijgangers niets verstoren. |
| Vuist maken (of lasso met twee vingers) | Deeltjes verzamelen rond je hand en het dichtstbijzijnde materiaal gaat open. |
| Hand naar het scherm duwen | Hetzelfde als een vuist: werkt ook op afstand, waar de Kinect vuisten minder goed ziet. |
| **K** | Kinect aan/uit |
| **L** | Hoe handen op het scherm komen: *wall* = je handen verschijnen waar je staat; *personal* = iedereen bestuurt het hele scherm |
| **G** | Grijpen met vuist + duwen / alleen vuist / alleen duwen |
| **Shift+K** | Simulator: nagebootste personen die zwaaien, grijpen en duwen, om zonder Kinect te testen |
| **D** | Debug: het Kinect-beeld rechtsonder (silhouetten, skeletten, handstatus, geluidsrichting, gezicht, vloer) |
| **M** | Spiegelen (geldt ook voor de Kinect) |

Instellingen staan in `CFG.kinect` bovenaan `index.html` (breedte van de zone, armbereik, duwafstand, ...).

**Op de Windows-pc met de Kinect**
1. Installeer het **Kinect for Windows SDK 2.0** (of de Runtime 2.0) en herstart.
2. Installeer `Data-Web-Wall-Demo-Setup-1.1.0-win-x64.exe` en start de app. De Kinect Bridge zit erin en start vanzelf.
3. Druk op **D** om te zien of de Kinect je ziet. In het paneel staat bij `kinect` hoeveel personen en handen hij volgt.

**Kinect op een andere pc dan het scherm** (bijv. de demo op een Mac)
1. Op de Windows-pc met de Kinect: `kinect-bridge/start-bridge-for-other-computer.bat` (toont het IP-adres).
2. Op de andere computer: start de app met `--kinect-host=<dat IP-adres>`, bijv.
   `open -a "Data Web Wall Demo" --args --kinect-host=192.168.1.20` op een Mac.

**Testen zonder Kinect**: `npm run start:kinect-sim`, of druk **Shift+K** in de app.

**Gezichtsherkenning** werkt alleen als `Microsoft.Kinect.Face.dll`, `Kinect20.Face.dll` en de map `NuiDatabase`
naast `KinectBridge.exe` staan. Lukt dat niet met de meegeleverde versie, draai dan `kinect-bridge/build.bat` op
de Windows-pc: die bouwt de bridge opnieuw met de bestanden van het SDK. De rest werkt ook zonder gezicht.

**Beperkingen**
- De Kinect v2 werkt alleen op een gewone **Windows-pc met Intel of AMD** en USB 3: niet op een Mac, niet in een
  virtuele machine, niet op Windows voor ARM. Daarom is er geen Windows-ARM-installer meer.
- Getest met de simulator en met een nagebootste bridge (op een Mac). Met een echte Kinect nog niet getest.

---

Deze applicatie verpakt de **Data Web · A@W arrival** interactieve Three.js / WebGL installatie (200.000 GPU-deeltjes + MediaPipe hand-tracking + ruimtelijke Web Audio) als een zelfstandige **Electron desktop-applicatie** voor **macOS (Apple Silicon / ARM64)** en **Windows (x86/x64 én ARM64)**.

Alle externe afhankelijkheden (**Three.js**, **GPUComputationRenderer**, **MediaPipe Tasks Vision WASM** en het **hand_landmarker.task** AI-model) zijn lokaal meegebundeld in de applicatie (`vendor/`). De applicatie werkt daardoor **100% offline** zonder afhankelijkheid van externe CDN's.

---

## 📦 Installatiebestanden (in je `Downloads` map)

In je `~/Downloads` map staan de volgende installers klaar:

| Platform | Architectuur | Bestand | Beschrijving |
| :--- | :--- | :--- | :--- |
| **macOS** | Apple Silicon (`arm64` — M1/M2/M3/M4) | `Data-Web-Wall-Demo-1.0.0-mac-arm64.dmg` | Sleep de app naar `Applications` (Programma's). |
| **Windows** | Intel / AMD 64-bit (`x64` / `x86_64`) | `Data-Web-Wall-Demo-Setup-1.0.0-win-x64.exe` | Windows installer met bureaublad- en startmenu-snelkoppeling. |
| **Windows** | Windows on ARM (`arm64`) | `Data-Web-Wall-Demo-Setup-1.0.0-win-arm64.exe` | Native ARM64 Windows installer (o.a. Snapdragon X / Surface). |

> **Tip voor macOS bij eerste keer openen:** Omdat het `.dmg`-bestand lokaal gebouwd is zonder betaald Apple Developer-certificaat, kan macOS Gatekeeper een melding tonen. Klik met de **rechtermuisknop op de app → Open** (of voer eenmalig `xattr -cr "/Applications/Data Web Wall Demo.app"` uit in de Terminal).

---

## 🛡️ Hoe de Watchdog werkt (Garantie: Nooit een leeg scherm)

Bij een langdurige beurs- of muurinstallatie (24/7 gebruik) kan een zware WebGL / Three.js GPU-simulatie na verloop van tijd te maken krijgen met:
- **WebGL Context Loss** (`webglcontextlost`) door een GPU-driver reset of energiebeheer;
- **Vastlopende render-loop** (`requestAnimationFrame` stopt door een shader-/geheugenfout);
- **FPS-degradatie of geheugenlekken** (JS heap of VRAM loopt vol na uren/dagen draaien);
- **Volledige freeze of crash van het Chromium Renderer- of GPU-proces**.

Om te garanderen dat de bezoeker **nooit naar een wit, zwart of leeg scherm kijkt**, is een **4-laags Watchdog-systeem** geïmplementeerd:

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Laag 1: In-Page Three.js & WebGL Watchdog (index.html)                    │
│  • Controleert elke seconde de requestAnimationFrame-loop (> 3.5s = fout) │
│  • Luistert direct naar 'webglcontextlost' & 'webglcontextcreationerror'  │
│  • Controleert gl.isContextLost() en GPUComputationRenderer status        │
│  • Bewaakt FPS (< 3 FPS gedurende 8s = herstart) & JS Heap geheugen (>88%)│
│  • Slaat elke seconde status & collectief geheugen op in localStorage     │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │ IPC Heartbeat (elke 1s) / Request-Restart
                                ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Laag 2: Electron Main Process Watchdog (main.js)                          │
│  • Controleert elke 1.5s of er nog heartbeats binnenkomen (timeout: 6.5s) │
│  • Luistert naar Chromium events: 'render-process-gone', 'unresponsive',  │
│    'did-fail-load' en 'child-process-gone' (GPU-proces crash)             │
│  • Automatische GPU-fallback: schakelt bij herhaalde GPU-fouten van       │
│    n=448 (200k deeltjes) terug naar n=256 (65k deeltjes)                  │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │ Trigger Herstel
                                ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Laag 3: Zero-Empty-Screen "Shadow Window Swap" (main.js + preload.js)     │
│  1. Het oude (bevroren) venster blijft op het scherm staan met het laatst │
│     getekende beeld — het venster wordt NIET eerst gewist of herladen!    │
│  2. Op de achtergrond maakt Electron onzichtbaar (show: false) een nieuw  │
│     venster aan met exact dezelfde positie/fullscreen-status.             │
│  3. Het nieuwe venster laadt Three.js, compileert de GLSL-shaders,        │
│     herstelt het collectieve geheugen uit localStorage en rendert de      │
│     200.000 deeltjes op de GPU.                                           │
│  4. Pas zodra frame #2 daadwerkelijk op de GPU getekend is, stuurt het    │
│     nieuwe venster het IPC-signaal 'watchdog:first-frame'.                │
│  5. Op dat exacte moment wordt het nieuwe venster zichtbaar gemaakt       │
│     bovenop het oude venster en wordt het oude venster vernietigd.        │
│  ➜ Resultaat: 0 milliseconden leeg scherm!                                │
└───────────────────────────────────────────────────────────────────────────┘
```

### Gedetailleerde uitleg per onderdeel

#### 1. In-Page Three.js & WebGL Watchdog (`index.html`)
In de render-loop van Three.js wordt bij elk getekend frame `watchdog.lastFrameTime = performance.now()` en `watchdog.frameCount` bijgewerkt. Daarnaast draait een onafhankelijke timer (`setInterval` elke 1000 ms) die de volgende controles uitvoert:
- **Render-loop stilstand:** Als `performance.now() - watchdog.lastFrameTime > 3500` ms, betekent dit dat `requestAnimationFrame` is gestopt of vastgelopen. De watchdog vraagt direct een naadloze herstart aan.
- **WebGL Context Loss:** Zodra de GPU-driver een `webglcontextlost` event vuurt op het `#gl` canvas of `renderer.getContext().isContextLost()` waar is, grijpt de watchdog onmiddellijk in.
- **NaN / Delta-time bescherming:** Als `dt` of `time` ooit `NaN` of oneindig dreigt te worden (wat in GLSL-shaders tot verdwijnende deeltjes zou leiden), wordt de tijdswaarde automatisch veilig begrensd.
- **FPS & Geheugenbewaking:** Als de framerate langer dan 8 seconden onder de 3 FPS zakt, of als de JavaScript heap meer dan 88% van de geheugenlimiet bereikt, voert de watchdog preventief een naadloze achtergrondwissel uit voordat een crash kan optreden.

#### 2. Behoud van Status & Collectief Geheugen (`localStorage`)
Elke seconde (en vlak vóór elke herstart) slaat de applicatie de actuele toestand op onder de sleutel `aaw_wall_watchdog_state_v1`:
- Het opgebouwde **collectieve geheugen** (`mem` en het aantal keer geopend `opens` van elk van de 33 materialen);
- Het gekozen **thema** (`dark` of `light`);
- Of het bedieningspaneel verborgen is (`H`) en of **hand-tracking** (`C`) actief was.

Wanneer het nieuwe venster op de achtergrond opstart, laadt het deze gegevens direct in voordat het eerste frame wordt getekend. Zelfs de camera-handtracking wordt automatisch hervat.

#### 3. Electron Main Process Heartbeat & Shadow Window Swap (`main.js`)
Als de JavaScript-thread in het renderer-proces volledig blokkeert (bijvoorbeeld door een oneindige lus of een WebAssembly/GPU deadlock), kan de pagina zelf geen code meer uitvoeren. Daarom bewaakt het **Electron Main-proces** (`main.js`) de pagina van buitenaf:
- Elke seconde stuurt de pagina via `preload.js` een `watchdog:heartbeat` IPC-bericht naar het Main-proces.
- Blijft deze heartbeat langer dan **6,5 seconden** uit, of meldt Chromium `render-process-gone`, `unresponsive` of een `GPU` child-process crash, dan start `triggerSeamlessRestart()` in `main.js`.
- Via de **Shadow Window Swap** blijft het huidige venster op het scherm staan totdat het nieuwe achtergrondvenster zijn eerste volledige Three.js-frame heeft gerenderd (`watchdog:first-frame`). Pas daarna vindt de wissel plaats.

#### 4. Systeem- en Kiosk-bescherming
- **Geen slaapstand of screensaver:** Via Electron's `powerSaveBlocker.start('prevent-display-sleep')` wordt voorkomen dat macOS of Windows het scherm dimt of uitschakelt.
- **Geen achtergrond-throttling:** Chromium-vlaggen (`--disable-renderer-backgrounding`, `--disable-background-timer-throttling`, `--ignore-gpu-blocklist`) zorgen dat Three.js altijd op volle snelheid blijft draaien.
- **Automatische cameratoestemming:** Electron keurt toegang tot de webcam voor MediaPipe hand-tracking automatisch goed zonder pop-ups die het beeld blokkeren.

---

## 🧪 Zelf de Watchdog testen

Je kunt de Watchdog op elk gewenst moment live testen in de applicatie:

1. **Via het toetsenbord (`Shift + W`):**
   Druk op **`Shift + W`** terwijl de applicatie draait. Dit simuleert een plotselinge stilstand van de Three.js render-loop.
   - Je ziet dat het beeld niet wit of zwart wordt;
   - Op de achtergrond start een nieuw venster op dat direct het collectieve geheugen en thema overneemt;
   - Binnen ~1–2 seconden neemt het nieuwe venster het naadloos over en zie je in het paneel linksboven: `watchdog     active (1× recovered)`.

2. **Via de Developer Console:**
   - `window.dataWeb.simulateCrash('freeze')` — simuleert een bevroren Three.js loop.
   - `window.dataWeb.simulateCrash('context-lost')` — forceert een echte `WEBGL_lose_context` GPU-crash.

---

## ⌨️ Sneltoetsen in de Applicatie

| Toets | Functie |
| :--- | :--- |
| **`C`** | Hand-tracking camera aan / uit |
| **`Pinch` / Muis ingedrukt** | Open de materiaalkaart van het dichtstbijzijnde materiaal |
| **`F`** of **`F11`** | Volledig scherm (Fullscreen) aan / uit (`Esc` verlaat fullscreen) |
| **`H`** | Verberg / toon het informatiepaneel linksboven |
| **`T`** | Wissel tussen donker (`noir d'ivoire`) en licht (`blanc ivoire`) thema |
| **`S`** | Ruimtelijk geluid (Web Audio) aan / uit |
| **`D`** | Debug-modus (cameravoorbeeld rechtsonder + hand-ringen) |
| **`M`** | Spiegel de camera horizontaal |
| **`R`** | Reset het collectieve geheugen van alle materialen |
| **`Shift + W`** | Simuleer een Three.js fout om het Watchdog-herstel te testen |

---

## 🛠️ Zelf bouwen vanuit de projectmap

Wil je in de toekomst aanpassingen maken aan `index.html` of `main.js` en de installers opnieuw genereren?

```bash
# Start de applicatie lokaal in ontwikkelmodus
npm start

# Bouw alleen de macOS ARM64 (.dmg) installer
npm run dist:mac

# Bouw de Windows x64 én ARM64 (.exe) installers
npm run dist:win

# Bouw alle installers (macOS + Windows x64 + Windows ARM64)
npm run dist:all
```
De gebouwde installers verschijnen in de `dist/` map.

