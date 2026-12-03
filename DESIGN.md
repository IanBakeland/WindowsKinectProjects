# Design guidelines: Data Web

How the *Data Web* wall looks, moves and responds, and how to change it without losing its identity. Every value below is taken from the code. The file named in each section is where the value lives.

## 1. Concept in one sentence

A calm, living cloud of material particles that **reacts to people's bodies** and slowly **remembers** what the crowd touched. The wall is the interface: there is no menu, no button and no instruction screen.

Design principles, in order of priority:
1. **Calm by default, alive on contact.** Without visitors the web folds slowly. Movement and sound swell only where hands are.
2. **The material is the hero.** Colour comes from the materials' categories. The UI stays neutral and small.
3. **Works for everyone at once.** Up to 6 people (12 hands), at any height, without touching anything.
4. **Never a blank screen.** A failure is handled out of sight (see the watchdog in README.md).

## 2. Colour

### Palette: *Les Couleurs Le Corbusier*

Chosen because it is the architectural colour system of reference, which fits a fair for architects. Values are in `src/palette.js` (`LC`). **They are estimates from photos.** Replace them with the official values when available and change nothing else.

| Name | Hex | Role |
| :--- | :--- | :--- |
| noir d'ivoire 4320E | `#23232b` | text (light theme), particle shadows (light theme) |
| blanc ivoire 4320B | `#ece6d3` | text (dark theme), background (light theme), Glass & Light (dark) |
| rouge vermillon 31 | `#a8172a` | primary button, Textile & Acoustics |
| rouge vermillon 59 | `#b71c25` | primary button hover |
| ombre naturelle 31 | `#4a463f` | Stone & Ceramics (light) |
| ombre naturelle claire | `#a39c94` | Stone & Ceramics (dark) |
| orange vif | `#c4391c` | Wood |
| bleu outremer foncé | `#1c2556` | Metal (light) |
| bleu céruléen 31 | `#1f6a8e` | Metal (dark), Glass & Light (light) |
| vert olive vif | `#8f8f1a` | Bio-based |
| bleu outremer 59, terre d'ombre brûlée 59 | `#1f3fbf`, `#2e2826` | defined, currently unused |

**Rule:** a colour belongs to a **material category** (`src/materials.js`, `colors: { light, dark }`). The same colour is used for its particles, its card label, its leader-line dot and its placeholder swatch. Do not introduce colours outside `LC` for content.

### Themes (key **T**)

| | Dark: *noir d'ivoire* (default) | Light: *blanc ivoire* |
| :--- | :--- | :--- |
| Background | radial `#2c2c34` → `#1f1f26` → `#141418` | radial `#f4efe0` → `#ece6d3` → `#ddd5c0` |
| Text | `#ece6d3` | `#23232b` |
| Secondary text | `#9b968a` | `#7a6f67` |
| Particle shadow / mix | `#18181e`, 0.2 | `#23232b`, 0.35 |
| Particle highlight | `#f7f2e4` | `#f7f2e4` |
| Brightness of lit side (`boost`) | 1.3 | 1.0 |
| Overlay lines (ink) | `rgb(236,230,211)` | `rgb(35,35,43)` |

Dark is the default because A@W's identity is black and white, and a dark room makes the particles glow. The theme is chosen with `?theme=` or **T**, and survives restarts.

### Status and debug colours (not part of the visitor-facing design)

- Kinect debug view, one colour per tracked person: `#4fc3f7 #ffb74d #81c784 #f06292 #ba68c8 #fff176` (`src/overlay.js`). Silhouettes use these at 45 % brightness on `#18181e`.
- Messages in the panel: `#a0461c`.
- C# test tools (WPF), dark tool UI: background `#15151A`, panel `#1E1E25`, text `#E8E6E0`, dim `#9A9892`, accent `#E05A4F`. KinectExplorer uses the same six person colours as the wall's debug view.

### Contrast (WCAG 2.1, measured on the solid colours)

| Pair | Ratio |
| :--- | :--- |
| Body text on background (both themes) | 13.1–13.6 : 1 |
| Button text on rouge vermillon | 7.4 : 1 |
| Card description (light / dark) | 9.6 / 8.2 : 1 |
| Hint text (light / dark) | 3.9 / 5.6 : 1 |
| Card meta line (light / dark) | 3.9 / 4.5 : 1 |

The hint and card meta line are below 4.5:1 in the light theme. That is acceptable for large, secondary text on a wall, but do not use these greys for anything essential.

## 3. Typography

- **UI font:** the system sans-serif stack `ui-sans-serif, -apple-system, "Helvetica Neue", Arial, sans-serif`. There are no web fonts, so it works offline and loads instantly.
- **Numbers and keys:** `ui-monospace, Menlo, monospace` (stats, `<kbd>`, debug labels). The WPF tools use Consolas.

| Element | Size | Weight / style |
| :--- | :--- | :--- |
| Card title | 17 px | 600 |
| Card description | 12.5 px, line-height 1.45 | 400 |
| Card category label | 10 px | 600, uppercase, letter-spacing .08em, category colour |
| Card meta (partner, "opened N×") | 11 px | 400 |
| Panel title | 13 px | 600, letter-spacing .02em |
| Panel text | 12 px, line-height 1.5 | 400 |
| Stats | 11 px monospace | `white-space: pre` (aligned columns) |
| Hint | 13 px | letter-spacing .03em |

The sizes are deliberately small: the panel is for staff and is hidden (**H**) during the exhibition. The particles and cards carry the experience. **If the wall is viewed from 2 m or more, scale the card (`.card` width and font sizes together), not individual elements.**

## 4. Layout and spacing

- **Screen edge margin:** 16 px everywhere (panel, previews, card clamping).
- **Radius:** 10 px for panel and cards, 8 px for previews, 7 px for buttons, 4 px for `<kbd>`.
- **Panel:** top-left, 270 px wide, padding 14 × 16 px, translucent with `backdrop-filter: blur(8px)`.
- **Card:** 280 px wide, 170 px image, body padding 12 / 14 / 14 px. It floats **40 px beside the hand**, on the right unless that would leave the screen, and is vertically centred on the hand and clamped to the 16 px margin.
- **Hint:** centred, 26 px from the bottom.
- **Debug previews:** bottom-right, 240 × 180 px (webcam) or 384 × 318 px (Kinect).

## 5. Components

| Component | Where | Behaviour |
| :--- | :--- | :--- |
| **Particle web** | `scene.js`, `shaders.js` | ~200k soft round points (65k on the fallback). Each material is a cluster, with filaments (25 % of particles) linking materials. Points are shaded by flow direction (fake volumetric light). Far points fade (fog from 9 to 13 units). |
| **Hand ring** | `overlay.js` | Thin ring (1 px, ink at 18 % opacity) around every active hand. Radius 18 px when open, shrinking to 10 px as the hand closes. This is the only feedback that "the wall sees you". |
| **Material card** | `cards.js`, `styles.css` | Image (or procedural swatch), category, name, description, partner, open count. One card per hand, so people can open cards side by side. |
| **Leader line** | `overlay.js` | 1 px line (ink at 45 %) from the material to the card, with a 4 px dot in the category colour. |
| **Info panel** | `index.html`, `app.js` | Staff-only status: fps, particles, hands, Kinect state, memory, sound, watchdog. Keys listed. |
| **Hint** | `index.html` | One line that disappears after the first mouse movement. |
| **Placeholder swatch** | `swatch.js` | Procedural texture per category (stone speckles, wood grain, brushed metal, weave, …), seeded per material, until real photos exist. |

## 6. Interaction

| Input | Moves the cloud | Opens a material |
| :--- | :--- | :--- |
| **Kinect** (up to 6 people) | raise a hand above the hip | close the hand (fist or "lasso"), or push it forward (from 0.38 m to 0.50 m in front of the shoulder). Mode: **G** |
| **Webcam** (MediaPipe) | move a hand | pinch thumb and index finger |
| **Mouse** | move | hold the button |

- **Mapping (L):** *wall*: each hand appears where the person stands (3.2 m of floor spans the screen). *Personal*: each person's arm reach (0.55 × 0.45 m) spans the whole screen.
- **Height:** vertical position is measured from each person's own shoulders, so children, tall people and wheelchair users reach the same area.
- **Picking up particles:** particles within 1.3 units of a hand attach (in about 0.4 s) and follow it. After release they drift back over about 4 s.
- **Opening:** the nearest material within 1.6 units opens. A card opens at 65 % closure and only closes below 35 % (hysteresis), so a half-closed hand does not flicker.
- **Collective memory:** a material near a hand warms up. Its memory grows by 5 % per second of warmth, and opening it adds 15 %. Memory never fades by itself (reset: **R**). Remembered materials glow towards a brighter version of their colour, and their points grow up to 70 % larger.
- **Mirror (M):** on by default, so moving right moves right on screen.

## 7. Motion

| What | Value | Where |
| :--- | :--- | :--- |
| Idle folding | `fold` 1.1, `foldSpeed` 0.07: one slow fold takes tens of seconds | `config.js` |
| Turbulence | curl noise, `flow` 0.4, `noiseSpeed` 0.05 | `config.js`, `shaders.js` |
| Hand smoothing | 0.45 per 1/60 s, **frame-rate independent** (same feel at 30, 60 or 160 fps) | `hands.js` |
| Card follows hand | 25 % of the distance per frame | `cards.js` |
| Card fade | opacity 0.35 s | `styles.css` |
| Hint fade | opacity 1.5 s | `styles.css` |
| Physics step | capped at 1/30 s, so a hitch never causes a jump | `app.js` |

All animation runs in the main loop (`requestAnimationFrame`) or in CSS transitions. There are no animation libraries. **Keep motion slow and continuous.** Fast flashes, bounces or shakes are against the concept.

## 8. Sound

Off by default (**S** or the button). The browser requires a user gesture first, and the hall may not want sound. Everything is generated live (`sound.js`):
- an open D chord drone whose voices drift around the listener (HRTF 3D panning)
- per hand, filtered noise that swells with movement, plus a soft tone for the nearest material
- a bell, placed in space, when a card opens

Each category has its own note in **D major pentatonic**, so any combination is consonant. Master volume: `CFG.volume` 0.6.

## 9. Accessibility

What the design does:
- **No touch, no precise pointing.** The whole arm, a fist or a push works, and the targets (1.6 units) are large.
- **Reach relative to the body.** Height does not matter (see Interaction).
- **Several people at once**, each with their own card.
- **Information is not colour-only.** Cards carry the category name as text next to the colour.
- **Sound is optional** and never carries information that the screen does not.
- High contrast for primary text (see Contrast).

Known gaps (not implemented):
- `prefers-reduced-motion` is not respected. The web always moves.
- The cards are not exposed to screen readers. The wall is a visual installation without keyboard navigation for visitors.
- The light theme's secondary greys are below 4.5:1.

## 10. Making changes

- **Colours:** change `LC` in `src/palette.js` and the per-theme category colours in `src/materials.js`. Change UI greys in `styles.css`. Keep the dark-theme overrides under `body[data-theme="dark"]` next to their light counterpart.
- **Materials:** edit `src/materials.js`. Changing the *number* of materials resets the saved memory (the count is compiled into the shader).
- **Motion feel:** change `CFG` in `src/config.js`. Most values can be tried live first: `dataWeb.CFG.flow = 0.8` or `dataWeb.uniforms.uFlow.value = 0.8` in DevTools (Ctrl+Shift+I).
- **Particle look:** `pointsVertexShader` / `pointsFragmentShader` in `src/shaders.js`. Test both themes. The look must also survive the 65k fallback.
- **Layout of the web:** `src/scene.js` with a seeded random generator. Reordering random calls changes the whole layout.
- **Checklist before committing a visual change:** both themes (**T**), the Kinect simulator with several people (`npm run start:kinect-sim`), a card near the right screen edge, and `npm test`.
