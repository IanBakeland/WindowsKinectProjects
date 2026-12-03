# Design guidelines: Data Web

How the *Data Web* wall looks, moves and responds to people, and how to change it without losing its identity. Every value below is taken from the code; the file named in each section is where it lives.

**Design reference.** The particle look comes from the TouchDesigner project `AW_materiaalmuur.9.toe`, through its web port *ThreeToTouchDesigner*. The shaders in `WallDemoKinect/src/shaders/` are simplified copies of that port. There is no Figma file. When this document and the TouchDesigner look disagree, the TouchDesigner look wins.

## 1. Concept in one sentence

A calm field of A@W product photos, made of 400,000 particles, that **moves with the people walking past** and **gathers the material in front of anyone who stops**. The wall is the interface: there is no menu, no button, no touch and no instruction screen.

Design principles, in order of priority:
1. **Material first.** The only colours on the wall come from the product photos. The particles show the material; they are not decoration.
2. **Calm by default, alive when people pass.** Without visitors the forms drift slowly (periods of 30 s to 3 min). A walker leaves a wake; a person who stops gets a dense shape of material.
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

- **Forms** (`blobs` 5): large organic clouds, together holding 93 % of the particles. Each drifts on its own slow path, turns, breathes, tilts in depth, and shows one product photo mapped across it.
- **Photo cycle** (`imageCycle` 20 s): each form moves on to another photo at its own moment. The new photo grows in as flowing regions (a slow noise "wipe"), never as a cut.
- **Overlaps**: where forms meet, each particle picks a form by weight and mixes in 15 % of the second strongest, so photos flow into each other.
- **Web**: the other 7 % of the particles drift across the whole wall in seven faint bands (`webAlpha` 0.1).
- **Organic warp, edge dust, shimmer, 3D turbulence**: one shared, slowly evolving noise field bends all forms; particles beyond 1.2 sigma stream outward and fade.
- **Folds**: ridged noise rendered into a 768 × 320 texture once per frame acts as fabric folds. Crests catch light, creases fall into shadow (`shading` 0.7).
- **Sprites**: every particle is a tiny lit sphere (`pointSize` 2.4 px at 1280 px wide) multiplied by its colour.
- **Grade**: vibrance 0.6 (lifts muted materials such as stone, linen and metal), soft S-curve contrast 0.25, warmth 0.04, exposure 0.1.

## 4. Interaction: walking and standing

People are tracked as **one point each** on the floor: from the first frame they are in view, found in the Kinect's depth image, and once its skeleton tracking has locked on (about a second later), its *SpineMid* joint. Their position across the room maps to a position across the wall (`CFG.kinect.width` 3.5 m of floor spans the whole wall). Height is ignored, so every visitor counts the same.

| What a person does | What the wall does | Values (`CFG.people`) |
| :--- | :--- | :--- |
| **Walks past** | **Wind**: particles around the person are dragged toward the person's speed, with a little gusty swirl. The spring that holds every particle pulls it back afterwards, so a walker leaves a wake that settles in 1–2 s. | wind starts at `walkMin` 0.25 m/s, full at `walkFull` 0.9 m/s; field `windRadius` 1.8 m (1.6× taller than wide, like a person); `windDrag` 8 /s; `windBoost` 2.6× the walker's speed |
| **Stands still** | **Gather**: after a moment, the material of the form behind the person assembles into a dense shape in front of them: a few merged lobes, with loose particles floating around it. The photo reads clearly in it. | standing = slower than `stillSpeed` 0.15 m/s for `stillDelay` 0.5 s; builds up in `attack` 1.6 s; shape `gatherRadius` 1.0 m at height `gatherY` −0.1 m |
| **Walks on or leaves** | The shape dissolves back into the flow. | `release` 2.5 s |

- **Why the wake is this strong:** with the first values (`windRadius` 1.3, `windDrag` 6, `windBoost` 1.8) a walker only stirred the field around them: too subtle to notice in passing. The wider, stronger wake sweeps visible streams across the wall and still settles smoothly, because it is drag toward the walker's speed, not a push (compared in the simulator, Dec 2026).
- **Why the shape builds up slowly:** a larger shape (`gatherRadius` 1.0) draws material from further away; with `attack` 1.6 s it arrives calmly instead of as a burst.
- **Why the delay before gathering:** people slow down and turn their heads while walking. Gathering only after 0.5 s of real standing keeps the wall calm for passers-by and makes the shape feel like an answer to *stopping*.
- **Why speed over the floor, not just sideways:** someone walking straight toward the wall is moving, not standing, so they make no shape until they stop.
- **Body sway** while standing is about 0.05 m/s, and the Kinect's joint noise about 1 cm. Both are well below `stillSpeed`; `velocitySmooth` (0.25 s) filters the noise before it becomes speed.
- **The shape trails the person** a little (`follow` 0.15 s), so it never moves rigidly.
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
| Particle spring | 0.8–2.0 rad/s per particle, critically damped (`response` 1, `damping` 1) | `particles.wgsl` |
| Colour changes | ~0.7 s, small changes almost instantly so photos stay sharp | `particles.wgsl` `COLOR_TIME` |
| Gather / dissolve | 1.5 s / 2.5 s | `config.js` |
| Physics step | at most 1/30 s per step; frame time capped at 0.1 s | `particles.wgsl`, `app.js` |

All motion is computed per frame on the GPU from time and the person slots. There are no animation libraries and no CSS animations on the wall. **Keep motion slow and continuous.** Flashes, bounces, shakes or anything that pops are against the concept.

## 10. Accessibility

What the design does:
- **No touch, no gesture, no precise pointing.** Walking and standing are enough.
- **Height does not matter.** Only the floor position counts, so children, tall people and wheelchair users get the same response.
- **Several people at once**, each with their own wake and their own shape.
- **No sound and no text** that a visitor would need.

Known gaps (not implemented):
- `prefers-reduced-motion` is not respected: the wall always moves. It is an ambient installation, not a page people have to read.
- People who stand at the edge of the Kinect's view (beyond ~70° wide) are tracked later or not at all.

## 11. Making changes

- **Feel of the interaction:** `CFG.people` in `src/config.js`. Try values live first in DevTools (Ctrl+Shift+I), e.g. `dataWeb.CFG.people.windDrag = 4`. Check with the simulator (`npm run start:kinect-sim`, **D**) and then on site with real people.
- **Kinect placement:** `CFG.kinect.width` (metres of floor across the wall) and `CFG.kinect.mirror`. Calibrate on site: walk from one edge of the view to the other and check that your marker (D) follows you across the whole wall.
- **The image:** `CFG.field` (the TouchDesigner parameters). Changing the shaders: `src/shaders/particles.wgsl` (keep the main function first in the file; `MAX_PEOPLE` must match `src/config.js`).
- **Photos:** replace the JPGs and `photos/photos.csv` (`id,file,…`, sorted by id). Every photo becomes a 512 × 512 layer, about 1 MB of GPU memory each.
- **Checklist before committing a visual change:** the simulator with several people walking and standing (**D** on), a gathered shape near the screen edge, a run at `--points=150000` (the GPU fallback), and `npm test`.
