# Design guidelines: Data Web

How the *Data Web* wall looks, moves and responds to people, and how to change it without losing its identity. Every value below is taken from the code; the file named in each section is where it lives.

**Design reference.** The particle look comes from the designer's TouchDesigner project `Particle_Web_Final.toe`, through its web port *TouchWall* (Dec 2026; before that, `AW_materiaalmuur.9.toe` via *ThreeToTouchDesigner*, which the WebGL2 field still shows). The WGSL shaders in `WallDemoKinect/src/shaders/` are copies of TouchWall's, without its touch, phone and word parts. There is no Figma file. When this document and the TouchDesigner look disagree, the TouchDesigner look wins.

## 1. Concept in one sentence

A calm field of A@W product photos, made of 400,000 particles, that **moves with the people walking past** and **builds a material in front of anyone who stops**. The wall is the interface: there is no menu, no button, no touch and no instruction screen.

Design principles, in order of priority:
1. **Material first.** The only colours on the wall come from the product photos. The particles show the material; they are not decoration.
2. **Calm by default, alive when people pass.** Without visitors the forms drift slowly (periods of 30 s to 3 min). A walker leaves a wake; a person who stops gets a material. With nobody there, the wall forms one by itself now and then.
3. **No learning needed.** Walking and standing are things everyone already does. Nobody has to raise a hand, make a gesture or know the wall is interactive.
4. **Works for everyone at once.** Up to 6 people, at any height, including wheelchair users and children: only where you are on the floor counts.
5. **Never a blank screen.** Failures are handled out of sight (watchdog, see README.md).

## 2. Visual principles

1. **Black is the canvas.** Pure black background (`#000`). There is only light where there is material.
2. **Depth through light, not blur.** Depth shows as point size, fade and fold shading. Photos stay sharp at every depth, because points are scaled along the camera ray.
3. **Soft edges everywhere.** Forms are gaussian clouds with dust at their edges. Gathered shapes have a noisy, evolving outline, and colours cross-fade (about 0.7 s).
4. **One light, top-left.** The sprite spheres (`sprite.wgsl`) and the fabric folds (`folds.wgsl`) are lit from the top-left. Keep that consistent.
5. **The photo stays readable.** Sideways turbulence is kept small and most movement goes into depth, so a photo mapped across a form can still be recognised.

## 3. The image

The wall is 6 m wide in the field's own units (`CFG.field.wallWidth`); its height follows the screen's aspect ratio. The camera exactly fits that width (40° horizontal field of view).

Values below are the WebGPU field (`CFG.field`); the WebGL2 field (`CFG.webgl`) keeps the earlier ones (5 forms, 20 s cycle, 2.4 px points, no bloom).

- **Forms** (`blobs` 6): large organic clouds, together holding 88 % of the particles. Each drifts on its own slow path, turns, breathes, tilts in depth, and shows one product photo mapped across it.
- **Photo cycle** (`imageCycle` 12 s): each form moves on to another photo at its own moment. The new photo grows in as flowing regions (a slow noise "wipe"), never as a cut.
- **Overlaps**: where forms meet, each particle picks a form by weight and mixes in 15 % of the second strongest, so photos flow into each other.
- **Web**: the other 12 % of the particles drift across the whole wall in faint bands (`webAlpha` 0.26).
- **Organic warp, edge dust, shimmer, 3D turbulence**: one shared, slowly evolving noise field bends all forms; particles beyond 1.2 sigma stream outward and fade.
- **Folds**: ridged noise rendered into a 768 × 320 texture once per frame acts as fabric folds. Crests catch light, creases fall into shadow (`shading` 0.7).
- **Sprites**: every web particle is a soft glowing point (`glow.wgsl`, `pointSize` 3.8 px at 1280 px wide); material particles are small crisp lit spheres (`sprite.wgsl`, 1.9 px) so the product stays sharp.
- **Materials** (`CFG.reveal`): a product photo without its background (`photos/cutout/`), 1.7 m tall, built from its own 480,000 particles that stream out of the person's spot. A depth map per product (`photos/depth/`) gives it volume shading. The web behind it darkens a little (`backing` 0.6) so it reads clearly.
- **Bloom** (`bloom` 0.35): a soft glow around bright particles.
- **Grade**: vibrance 0.6 (lifts muted materials such as stone, linen and metal), soft S-curve contrast 0.25, warmth 0.04, exposure 0.1.

## 4. Interaction: walking and standing

People are tracked as **one point each** on the floor: from the first frame they are in view, found in the Kinect's depth image, and once its skeleton tracking has locked on (about a second later), its *SpineMid* joint. Their position across the room maps to a position across the wall (`CFG.kinect.width` 3.5 m of floor spans the whole wall). Height is ignored, so every visitor counts the same.

| What a person does | What the wall does | Values (`CFG.people`) |
| :--- | :--- | :--- |
| **Walks past** | **Wake**: particles around the person are dragged along with them, with turbulence; a fast walker also pushes them aside. The spring that holds every particle pulls it back afterwards. | wind starts at `walkMin` 0.25 m/s, full at `walkFull` 0.9 m/s; `CFG.physics.wake` 1.0, `wakeRadius` 0.9 m |
| **Stands still** | **Material**: after a moment, a product is built in front of them from particles that stream out of their spot, in colours that match the web there (`materials.js`). It stays where it formed, even if the person sways. | standing = slower than `stillSpeed` 0.15 m/s for `stillDelay` 0.5 s; forms in `formTime` 2 s; 1.7 m, above `gatherY` −0.1 m |
| **Two people with a material** | A bridge of web particles grows between them. | `CFG.connect`: closer than 7 m, grows in 3.5 s |
| **Walks on or leaves** | The material flows back into the web. | `release` 4.5 s |
| **Nobody there** | An invisible visitor stands still at a random spot: a material forms by itself, stays, and flows back. It leaves as soon as someone is in view. | `ambient`: after `gap` 5 s, for `hold` 12 s, over `spread` 0.8 of the width |

- **Why the wake has its own radius:** TouchWall's wake followed a hand on the wall (0.45 m); a walking body is bigger, so `wakeRadius` is twice that. In the WebGL2 field the older wind values apply (`windRadius`, `windDrag`, `windBoost`).
- **Why the ambient visitor:** an empty wall that only drifts never shows what it is about. A material forming by itself, calmly and rarely, invites people to stop.
- **Why the delay before gathering:** people slow down and turn their heads while walking. Gathering only after 0.5 s of real standing keeps the wall calm for passers-by and makes the shape feel like an answer to *stopping*.
- **Why speed over the floor, not just sideways:** someone walking straight toward the wall is moving, not standing, so they make no shape until they stop.
- **Body sway** while standing is about 0.05 m/s, and the Kinect's joint noise about 1 cm. Both are well below `stillSpeed`; `velocitySmooth` (0.25 s) filters the noise before it becomes speed.
- **Sound** (`src/sound.js`, `sound.json`): the room has a soft breathing drone. A walker brings a soft rush of air that moves with them across the speakers (about 7 dB louder on their side) while the drone dips a little; standing brings a quiet note for that part of the wall, and a bell rings where a material starts to form. Sound follows the same rule as the image: slow, soft, never a signal anyone has to react to.
- **Webcam** (testing only, `--camera`): no depth, so only sideways movement counts (see WallDemoKinect/README.md).
- **Mouse** (testing only): drag on the wall. Moving is wind, holding still is gather. It only counts while the button is held, so a cursor left on the wall screen never gathers material.

## 5. Colour

| Role | Value | Where |
| :--- | :--- | :--- |
| Background | `#000000` | `styles.css`, the renderer's clear colour, `main.js` window background (no flash while a window loads) |
| Content | the 213 product photos (25 A@W categories) | `WallDemoKinect/photos/` |
| Staff panel text | `#ece6d3` (blanc ivoire), stats `#c9c3b3`, secondary `#9b968a` | `styles.css` |
| Staff panel background | `rgba(22,22,28,.6)` with an 8 px blur | `styles.css` |
| Panel messages | `#e0894f` | `styles.css` |
| Debug colours, one per person | `#4fc3f7 #ffb74d #81c784 #f06292 #ba68c8 #fff176` (mouse: white) | `src/overlay.js` |

**Rule:** never add colour to the particle field from outside the photos. The panel and the debug view are tools for staff, not part of the visitor's image.

C# test tools (WPF, `experiments/`): background `#15151A`, panel `#1E1E25`, text `#E8E6E0`, dim `#9A9892`, accent `#E05A4F`. KinectExplorer uses the same six person colours as the debug view.

## 6. Typography

- **UI font:** `ui-sans-serif, -apple-system, "Helvetica Neue", Arial, sans-serif`. No web fonts: works offline, loads instantly.
- **Numbers, keys, debug labels:** `ui-monospace, Menlo, monospace`.
- Panel title 13 px / 600; panel text 12 px, line-height 1.5; stats 11 px monospace (`white-space: pre` for aligned columns); debug labels 12–13 px.
- There is **no text for visitors** on the wall. The panel is for staff and is hidden with **H** during the exhibition.

## 7. Layout and spacing

- Screen-edge margin: 16 px (panel, infrared view).
- Radius: 10 px panel, 8 px infrared view, 4 px `<kbd>`.
- Panel: top-left, 290 px wide, padding 14 × 16 px.
- Infrared view (debug): bottom-right, 512 × 424 px (the Kinect's own resolution).

## 8. Debug view (D)

For staff, to set up and calibrate the Kinect on site:
- **Infrared view**, bottom-right: what the Kinect sees, as its infrared image (lighting in the hall does not matter: the Kinect lights the scene itself). Every tracked person gets a circle in their colour, an **arrow of their movement over the floor** (sideways is sideways; walking toward the sensor points down), their distance and speed, and `wind` or `gather`.
- **On the wall**, per person: a ring with the gather radius that fills while the material gathers, and an **arrow of the wind** (1 m/s = 1 m on the wall).
- The Kinect only sends the infrared image while the debug view is open.

## 9. Motion

| What | Value | Where |
| :--- | :--- | :--- |
| Form drift | 0.45 m, periods ~40–90 s | `config.js` `drift`, `particles.wgsl` `makeForm` |
| Particle spring | 0.8–2.0 rad/s per particle, a little overshoot (`response` 1, `damping` 0.65) | `sim.wgsl` |
| Colour changes | ~0.7 s, small changes almost instantly so photos stay sharp | `sim.wgsl` `COLOR_TIME` |
| Material forms / flows back | 2 s (+ 1 s travel) / 4.5 s | `config.js` `CFG.reveal` |
| Physics step | at most 1/30 s per step; frame time capped at 0.1 s | `sim.wgsl`, `app.js` |

All motion is computed per frame on the GPU from time and the person slots. There are no animation libraries and no CSS animations on the wall. **Keep motion slow and continuous.** Flashes, bounces, shakes or anything that pops are against the concept.

## 10. Accessibility

What the design does:
- **No touch, no gesture, no precise pointing.** Walking and standing are enough.
- **Height does not matter.** Only the floor position counts, so children, tall people and wheelchair users get the same response.
- **Several people at once**, each with their own wake and their own shape.
- **No text, and nothing depends on hearing.** The sound adds to what the wall shows; with it muted (**S**) nothing is lost.

Known gaps (not implemented):
- `prefers-reduced-motion` is not respected: the wall always moves. It is an ambient installation, not a page people have to read.
- People who stand at the edge of the Kinect's view (beyond ~70° wide) are tracked later or not at all.

## 11. Making changes

- **Feel of the interaction:** `CFG.people` in `src/config.js`. Try values live first in DevTools (Ctrl+Shift+I), e.g. `dataWeb.CFG.people.windDrag = 4`. Check with the simulator (`npm run start:kinect-sim`, **D**) and then on site with real people.
- **Kinect placement:** `CFG.kinect.width` (metres of floor across the wall) and `CFG.kinect.mirror`. Calibrate on site: walk from one edge of the view to the other and check that your marker (D) follows you across the whole wall.
- **The image:** `CFG.field`, `CFG.reveal` (the TouchDesigner parameters). Changing the shaders: `src/shaders/*.wgsl` (keep the main function first in each file; `MAX_TOUCHES` in `sim.wgsl` must match `MAX_PEOPLE` in `src/config.js`).
- **Sound:** export a new `sound.json` from the Data Web sound tool. How people play it (panning, a walker's loudness, the drone's dip) is at the top of `src/sound.js`; check it with the simulator on stereo speakers: a walker must be heard moving from one side to the other.
- **Photos:** replace the JPGs and `photos/photos.csv` (`id,file,…`, sorted by id), and give every photo a cut-out and a depth map with the same id (`photos/cutout/`, `photos/depth/`, made in TouchWall) and a row in `colors.csv`. Every image becomes a 512 × 512 layer, about 1 MB of GPU memory each.
- **Checklist before committing a visual change:** the simulator with several people walking and standing (**D** on), a gathered shape near the screen edge, a run at `--points=150000` (the GPU fallback), and `npm test`.
