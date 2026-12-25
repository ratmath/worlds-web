# RatMath Worlds on the web

The app's worlds as static web pages, drawn with WebGL 2: the same pictures,
guided tours and control panels as the native app. `index.html` is the library,
with a card for each world. There is no build step and nothing to install.

The native app (Swift, SwiftUI and Metal, for macOS, iOS and visionOS) is kept in a
separate repository; the "Native" file names below refer to it.

## Guides

The homepage links to [First questions](guides/RatMath-Worlds-First-Questions.pdf)
and the [Illustrated manual](guides/RatMath-Worlds-Manual.pdf). The PDFs open
separately so a reader can keep an experiment on screen. The public files and
their previews come from the umbrella repository's guide build.

## Run it

Serve this folder with any static file server and open it in a browser:

```bash
python3 -m http.server 8000
```

Then visit <http://localhost:8000>. Opening `index.html` straight from disk does
not work, because browsers refuse to load JavaScript modules from `file://`.

Every world's page takes `?tourStep=N` to open directly on that tour stop,
mirroring the native launch argument, and keeps the scene on screen in its address
after `#`, so a copied link opens the same view. A scene in the hash takes
precedence over a launch argument; launch arguments are removed when the scene
is saved. Mandelbulb includes its shape, camera and orbit-explorer settings.
Babel and the gallery include zoom as a fifth view number; old four-number
addresses remain readable.

## Publish it

The repository includes a GitHub Pages workflow
(`.github/workflows/pages.yml`) that checks it on pull requests and publishes
successful pushes to `main`. Deployment waits only for the quick checks: the
numerical regressions, Babel reference vectors and local link checks, a few
seconds in all. The Chromium browser scenarios are run on your own machine
before pushing (see Checks).
Only HTML, CSS, the favicon, `thumbs/` and `src/` go into the published `_site/` folder;
repository files and tests stay out of the deployment. After
pushing the repository to GitHub, switch it on once under
**Settings → Pages → Source: GitHub Actions**. The site then appears at
`https://<user>.github.io/<repository>/`.

All paths in the page are relative, so the folder also works unchanged on any
other static host. A headset needs the page served over `https`, which Pages
provides.

## Controls and reading

Each world's controls include **Share view**, **Bookmark view**, **Bookmarks**
and **Picture quality**. Bookmarks stay in the current browser; storage or
clipboard restrictions show a usable fallback. **Auto** adjusts resolution while
moving and caps it on phones; **Economy** reduces the workload; **High** raises
the resolution cap. A lost WebGL context shows a recovery message and rebuilds
its resources when restored, preserving the scene.

Babel always opens each book with its original page layout, including on a phone.
**Reader mode** switches to larger, wrapping text with vertical scrolling and
fixed page controls. The toggle applies to the current book and stays active
when changing its pages; a newly opened book or a reload starts in the original
layout. Empty shelves disable page controls.

Eversion and attractors pause on the displayed frame and resume from it. Both
have playback speed controls. Shared links capture a still frame. The browser's
reduced-motion preference disables automatic playback and makes guided tours
move directly to their destination. Background tabs stop drawing and advancing
playback.

The gallery's formula field reports stack underflow and overflow, maximum stack
use, and how its results become colours. Invalid edits leave the last working
picture visible.

## Arriving in a world

A world opened with nothing after `#` greets the visitor: a card with what the
world is, the ways in (guided tour, ride, explore alone) and its sights to ride
to, while the picture flies in from farther off. Touching the picture puts the
card away. A link to a place (`#…`), `?tourStep=` and `?ride` skip the
greeting, and `?plain` opens the world as it stands, for pictures and tests.
The pictures on the library's cards live in `thumbs/` and are made by
`shared/make-thumbnails.mjs` in the supervisor repository. Babel, the gallery
and the Mandelbulb have pages of their own; they show the same card
(`src/welcome.js`), whose stops open the tour at that place.

Every world has the app's explorer (the gallery has none in either): one
point, set by clicking the picture, typing or the arrow keys, the verdict on
it, a table of steps, and the chosen step worked out. The engine shows a
world's `explorer`, which has the same fields as the app's `WorldExplorer`;
each world's report is carried over from its Swift file. The Mandelbulb's
explorer is its page's own.

Every world has a ride. Six find their own way and never repeat: the
Mandelbrot set dives into its border, the Menger sponge is flown through by
its tunnels, the Lorenz attractor is ridden along its path, spherical space
and the hyperbolic room are wandered through on foot, and the Escher stairs
are climbed, doors and all (`?ride=7` gives the same route every time). In
the other worlds the ride goes round the sights, one after another, with
settings for the pace and the pause at each. When a picture comes to rest, the
sharper drawing of it fades in over the rough one in a quarter of a second.

## Checks

The site itself still needs no dependencies or build step. Development checks
use Node.js 22 or newer:

```bash
npm test
```

This covers every world's tour states and scene serialization, malformed input,
playback, formula evaluation rules, graphics recovery and XR startup cleanup.
It also runs the Swift/JavaScript Babel reference vectors.

The Chromium browser suite covers all world pages, tours, the welcome and
rides to sights, sharing, the phone reader, empty shelves, keyboard navigation,
bookmarks and actual WebGL context loss/restoration. It takes about a minute
and is run on your own machine, not on GitHub. Once:

```bash
npm ci
npx playwright install chromium
```

Then, before pushing, everything together:

```bash
npm run check
```

`npm run hooks` switches on a pre-push hook that does this for you on every
push (`git push --no-verify` skips it once). A push to GitHub runs only
`npm test`, which takes a few seconds and installs nothing, and then
publishes; so a push that skips the local check can publish a page the browser
tests would have caught.

## Mandelbulb

`mandelbulb.html` has the orbit explorer as well as the tour; `?explorer=1` opens
in it.

| Web | Native |
| --- | --- |
| `src/shaders.js` | `Renderer/Shaders/Mandelbulb.metal` |
| `src/math.js` | `Model/MandelbulbParameters.swift` |
| `src/model.js` | `Model/MandelbulbModel.swift` |
| `src/tour.js` | `Model/MandelbulbTour.swift` |
| `src/renderer.js` | `Renderer/MandelbulbMetalView.swift` |
| `src/xr.js` | `Immersive/` |
| `src/main.js`, `style.css` | `App/` views |

The shader's field and shading functions are a line-for-line translation of the
Metal source, and the tour text is copied from the Swift file. A change to either
native file needs the same change here.

## Immersive mode

On a browser with WebXR (Safari on Apple Vision Pro, the Meta Quest browser), the
Mandelbulb's control panel shows **Enter immersive space**. It places the Mandelbulb about
1.45 m ahead at sculpture scale. Pinch and move one hand to rotate; hold two
pinches and change their separation to resize.

This path has not yet been run on a headset. Its resolution scale, ray-step budget
and gesture gains in `src/xr.js` are first guesses that need tuning on a device.
Compared with the native visionOS renderer it has no passthrough, no eye-tracked
foveation and no in-space control window.

## Library of Babel

`babel.html` is the Library of Babel world: the same galleries, books and addresses
as the app. Whatever follows `#` in the address is the place on screen, in the code
the app's address bar takes, with where you stand added after `~`:

```
babel.html#borges:7K2M-9QXD:2.4.17.112~0.00,1.77,0,-3
```

so a copied link opens the same room, book, page and view anywhere. `?tourStep=N`
(0 to 10) opens on a tour stop.

| Web | Native |
| --- | --- |
| `src/babel/library.js` | `Worlds/Babel/BabelLibrary.swift`, `BabelAddress.swift` |
| `src/babel/world.js` | `Worlds/Babel/BabelWorld.swift` |
| `src/babel/shader.js` | `Worlds/Shaders/Babel.metal` and the `BabelRoom` headers, by `make-shaders.py` |
| `src/babel/main.js`, `tour.js` | `Worlds/Babel/BabelViews.swift` and the shared world screen |

The two versions must produce the same book for the same address. `node
babel-test.mjs` checks the JavaScript against `babel-vectors.txt`, a list of
addresses with the answers the Swift version gives.

## Art gallery

`gallery.html` is the art gallery world: the library's rooms hung with pictures that
are worked out from a scheme and the place each frame hangs, a different scheme on
every floor. The address after `#` is `design:column,row,floor:wall.picture`, as in
the app, with where you stand after `~`:

```
gallery.html#g8.w6.v3.s2:0,0,5:2.1
gallery.html#=xy*4*s:0,0,9
```

`src/gallery/logic.js` is `Worlds/Gallery/GalleryWorld.swift`, and
`src/gallery/shader.js` is `Worlds/Shaders/Gallery.metal`.

## Exploring surfaces by hand

In **Riemann surfaces**, turn the white bead on the input circle. Turn the
gold bead to move the cut. Compare One branch with Joined sheets at the
same input. The Path explorer lists both readings every quarter turn.
One positive turn adds 2πi to the logarithm and exchanges the square roots.
The cube roots return after three. The surface is a projection of a complex
graph. The chosen height and the colour together specify the output.
The logarithm shows a finite part of its infinite cover. The mesh omits a
small neighbourhood of zero. The cut angle stays between 1° and 359° so the
positive real starting point always belongs to the chosen branch.

For **√(z² − ¼)**, drag the white input bead around the two gold points.
The right disc follows the root continuously. Choose **Real height** or
**Imaginary height** under **Output** to see the lift on the two sheets.
The other coordinate is encoded by colour. The ribbons are sections of
z = cosh(u + iv)/2, w = sinh(u + iv)/2.
Rewind **Trace** to resume
from an earlier point or draw again from zero. The path holds up to 512
samples. A segment that comes within 0.045 of a branch point is rejected.
The two winding numbers add, so an odd sum on a closed path exchanges
the roots. Try **Right only**, **Both** and **Figure eight**.

**Cut and glue** opens a centre slit on a cylinder or a half-twisted band.
Use the gold handle horizontally for the short seam and the cyan one
vertically for the cut. In Torus, close the short seam before joining the
rims. Open the seam explorer to compare the pieces and boundary circles.

**Parallel transport** carries a tangent vector along a spherical triangle
or a latitude without spinning in the tangent plane. Drag white sideways
to travel. Compare the final turn with the signed area in radians modulo
one revolution. The arrow explorer lists points and vectors around the loop.

In **Curvature**, drag a bead up to pull or down to push. Move the grips
with Turn grips and White latitude. Open the explorer and tap the deformed
surface to measure a local patch. The mesh has shared vertices across its
seams. Angle deficits divided by vertex area estimate Gaussian curvature.
Cotangent weights give an estimate of signed mean curvature. The two sums
of positive and negative deficits measure the total Gaussian curvature
even when the colours show H. Switching between sphere and torus replaces
the mesh. Pulling a bead preserves its topology.

In **Knots**, take hold of a strand or drag the background to orbit. Each
pull is a smooth bounded displacement of nearby space. Its derivative has
norm at most 1.15 / √e, strictly less than one, so the map obtained by
adding it to the identity is injective. The tube is a visual approximation
of the centre line. Keep pulls rewinds up to seven grabs. Rewind one or more
to take a different route. Try Tangled unknot and Relax, then try the same
thing with the trefoil.

In **Sphere eversion**, drag the white bead down to advance or up to reverse.
This follows the smooth eversion, which permits the surface to pass through
itself. In **Soap films and the gyroid**, choose Catenoid and helicoid.
Drag the white bead sideways and compare the position and curvature of
the same material point in the film explorer.

In a multitouch browser, place one finger on each of two different
Curvature beads to move both independently. Other two-finger gestures
still zoom. Shared Riemann views include the freehand samples.

## The other worlds

| Page | World | Web | Native |
| --- | --- | --- | --- |
| `menger.html` | Menger sponge | `src/worlds/menger.js` | `Worlds/Menger/MengerWorld.swift` |
| `hyperbolic-plane.html` | Hyperbolic plane | `src/worlds/hyperbolic-plane.js` | `Worlds/Hyperbolic/HyperbolicPlaneWorld.swift` |
| `hyperbolic-space.html` | Hyperbolic room | `src/worlds/hyperbolic-space.js` | `Worlds/Hyperbolic/HyperbolicSpaceWorld.swift` |
| `spherical-space.html` | Spherical space | `src/worlds/spherical-space.js` | `Worlds/Spherical/SphericalSpaceWorld.swift` |
| `recursive-room.html` | Recursive room | `src/worlds/recursive-room.js` | `Worlds/Recursive/RecursiveRoomWorld.swift` |
| `escher.html` | Escher stairs | `src/worlds/escher.js` | `Worlds/Escher/EscherWorld.swift` |
| `four-d.html` | 4D slices | `src/worlds/four-d.js` | `Worlds/FourD/FourDWorld.swift` |
| `quaternion-julia.html` | Quaternion Julia set | `src/worlds/quaternion-julia.js` | `Worlds/FourD/QuaternionJuliaWorld.swift` |
| `topology.html` | One-sided surfaces | `src/worlds/topology.js` | `Worlds/Topology/TopologyWorld.swift` |
| `eversion.html` | Sphere eversion | `src/worlds/eversion.js` | `Worlds/Eversion/EversionWorld.swift` |
| `attractors.html` | Strange attractors | `src/worlds/attractors.js` | `Worlds/Dynamics/AttractorWorld.swift` |
| `lorentz.html` | Near the speed of light | `src/worlds/lorentz.js` | `Worlds/Relativity/LorentzWorld.swift` |
| `riemann.html` | Riemann surfaces | `src/worlds/riemann.js` | `Worlds/Surfaces/RiemannWorld.swift` |
| `curvature.html` | Curvature | `src/worlds/curvature.js` | `Worlds/Surfaces/CurvatureWorld.swift` |
| `seams.html` | Cut and glue | `src/worlds/seams.js` | `Worlds/Surfaces/SeamsWorld.swift` |
| `transport.html` | Parallel transport | `src/worlds/transport.js` | `Worlds/Surfaces/TransportWorld.swift` |
| `geodesics.html` | Geodesics | `src/worlds/geodesics.js` | `Worlds/Geodesics/GeodesicWorld.swift` |
| `knots.html` | Knots | `src/worlds/knots.js` | `Worlds/Knots/KnotWorld.swift` |
| `powers-of-ten.html` | Powers of ten | `src/worlds/powers-of-ten.js` | `Worlds/Zoom/PowersOfTenWorld.swift` |
| `black-hole.html` | Black hole | `src/worlds/black-hole.js` | `Worlds/Relativity/BlackHoleWorld.swift` |
| `hopf.html` | Hopf fibration | `src/worlds/hopf.js` | `Worlds/Spherical/HopfWorld.swift` |
| `gyroid.html` | Soap films and the gyroid | `src/worlds/gyroid.js` | `Worlds/Topology/GyroidWorld.swift` |
| `impossible.html` | Impossible objects | `src/worlds/impossible.js` | `Worlds/Escher/ImpossibleWorld.swift` |
| `life-tower.html` | Game of Life tower | `src/worlds/life-tower.js` | `Worlds/Dynamics/LifeTowerWorld.swift` |
| `sphere-packing.html` | Sphere packing | `src/worlds/sphere-packing.js` | `Worlds/Recursive/SpherePackingWorld.swift` |

A world that moves by itself (the zoom, the tower being built) has an
`advance(state, seconds)` that takes it on and says whether it moved.

The **Further reading** at the foot of every world's controls comes from
`src/references.js`, which `shared/make-references.py` in the supervisor
repository writes for the web and the app from one list.

The library's **2D worlds** card opens a second shelf, `flat.html`, of flat pictures
that are dragged to pan, scrolled or pinched to zoom about the pointer, and
double-clicked to dive into. Their panels lead back to the shelf.

| Page | World | Web | Native |
| --- | --- | --- | --- |
| `mandelbrot.html` | Mandelbrot and Julia sets | `src/worlds/mandelbrot.js` | `Worlds/Flat/MandelbrotWorld.swift` |
| `logistic.html` | Logistic map | `src/worlds/logistic.js` | `Worlds/Flat/LogisticWorld.swift` |
| `newton.html` | Newton's method | `src/worlds/newton.js` | `Worlds/Flat/NewtonWorld.swift` |
| `newton-lab.html` | Newton's laboratory | `src/worlds/newton-lab.js`, `formula-program.js` | `Worlds/Flat/NewtonLabWorld.swift`, `FormulaProgram.swift` |
| `henon.html` | Hénon's attractor | `src/worlds/henon.js` | `Worlds/Flat/HenonWorld.swift` |
| `chaos-game.html` | Chaos game | `src/worlds/chaos-game.js` | `Worlds/Flat/ChaosGameWorld.swift` |
| `pendulum.html` | Magnetic pendulum | `src/worlds/pendulum.js` | `Worlds/Flat/PendulumWorld.swift` |
| `penrose.html` | Penrose tilings | `src/worlds/penrose.js` | `Worlds/Flat/PenroseWorld.swift` |
| `apollonian.html` | Apollonian gasket | `src/worlds/apollonian.js` | `Worlds/Flat/ApollonianWorld.swift` |
| `flatland.html` | Flatland | `src/worlds/flatland.js` | `Worlds/Flat/FlatlandWorld.swift` |

A flat world may also give the engine `flatCentre` (which values hold the centre of
the view, so that zooms keep their target still), `zoomTarget` (the state a
double-click or the wheel leads to), `tap`, `labels` (lettering over the picture,
such as the numbers along the logistic map's axes) and `urlDigits`. A world may also give
`shaderData`, a longer table of numbers that reaches its shader as a float texture
(`wData`); the Mandelbrot set uses it for the reference orbit that lets it zoom
past a shader's seven digits. Newton's laboratory uses it for the program its typed
formula is read into, and `extend`, which lets a world add furniture of its own to
the control panel, for the box the formula is typed in. Beyond 10¹²× its centre and that orbit are kept in
double-double arithmetic (`src/worlds/wide.js`, about 32 digits; `flatCentreLow`
names the values holding the small halves), which reaches 10²⁶×. The later four set
`flatFocus` instead and pan and zoom with the camera's own focus and distance, looking
straight down, so that a fragment shader and the line renderer agree on places. They share
`src/worlds/flat-support.js`.

These all run on `src/worlds/engine.js`, which is `Worlds/Core` for the web: the
state and its thirty-two numbers, keyframed tours, the control panel built from a
world's control groups, the orbit camera, and the renderers for glowing lines and
triangle meshes. A world is one module exporting an object with the same fields as
the app's `World`, translated by hand from its Swift file; the tour's words are
copied. A change to a Swift world needs the same change in its module. The
web explorers use the same coordinates and results. A world can supply
`grips` to let a pointer grab a specific part of a mesh before falling back
to camera rotation. The app also displays these meshes in a visionOS volume.

What follows `#` is the scene, written as the numbers that differ from the
world's defaults: `v` the world's own values, `c` the camera's yaw, pitch and
distance, `f` the point it orbits and `p` the colour scheme:

```
menger.html#v=5,0,1&c=0.785398,-0.6155,3.3&p=2
```

## Shaders

Apart from the Mandelbulb, every world is drawn by the same shader code in the app
and here. The Metal files are the source, and

```bash
python3 shared/make-shaders.py
```

run from the supervisor repository that holds the app and this repository side by
side, rewrites `src/babel/shader.js`, `src/gallery/shader.js` and the files in
`src/worlds/shaders/` from them. Run it after changing any `.metal` file or header
in `Worlds/Shaders`. The shaders for lines and meshes (`WorldLines.metal`,
`WorldMesh.metal`) are small and written out by hand in `src/worlds/engine.js`.

## Licence

MIT; see [LICENSE](LICENSE).

## Powers of ten

The source is in `src/worlds/powers-of-ten.js` and the maps in `src/worlds/textures/`.

Use **Camera → Go to** for the reader, clouds, Earth and Moon, the inner planets,
the full Solar System, a particular planet or the Milky Way. Drag to turn a globe
or tilt the orbital and galactic views. Select **Drag → Pan** to move the view
sideways. Tap a planet to visit it. At a wide scale, tap the inner group first.

**↑** approaches and **↓** backs away. **E** looks up over the meadow and **Q**
looks down from the same altitude. The last two buttons on the movement pad
do the same thing. In the upward view the readout gives altitude, from 0.5 m to
180 km. The cloud volume spans 1.2 to 2.8 km and can be crossed in either
direction. The arrow keys slow down through this layer. Automatic journeys
keep the selected pace. With the scale explorer open, the arrow keys move its
probe instead.

The normal camera distance is half the shorter span in metres. Looking up
uses reciprocal altitude, so all zoom inputs still approach in the same
direction. The orbits use illustrative phases and circular paths. Distant bodies
are enlarged for visibility. Local landscapes and cloud patterns are simulated.
The reader, leaf, rock, core, Mars and Moon have microscopic scenes. The six
other planets stop at a close surface view.

The three local JPEGs are loaded as mipmapped colour textures in shader order.
They work without fetching imagery from another site.

- `ten-reader.jpg` is an original AI-generated illustration. The origin is on
  the reader’s right hand, at pixel (699, 224) on a 1024 × 1536 image.
- `ten-earth.jpg` uses NASA’s [Blue Marble land, ocean and ice mosaic](https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57730/land_ocean_ice_2048.jpg),
  credited to NASA Goddard and the [Blue Marble team](https://science.nasa.gov/resource/blue-marble/).
- `ten-moon.jpg` uses a [frame](https://svs.gsfc.nasa.gov/vis/a010000/a010800/a010843/evol_moon_2048x1024.00252_print.jpg)
  from [Science On a Sphere — Evolution of the Moon](https://svs.gsfc.nasa.gov/10843/),
  by Chris Smith, NASA Goddard Scientific Visualization Studio and the Lunar Reconnaissance Orbiter team.
