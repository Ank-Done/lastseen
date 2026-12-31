# src/see: from pictures to places

Pure TypeScript on plain RGBA buffers. No DOM, so every call runs in a worker. Metres, right-handed, y up, as in
`src/model`. Pixel coordinates: `u` to the right, `v` down, the centre of the first pixel is (0.5, 0.5).

```ts
import * as see from '../see'
```

A **mark** is what `makeCode` prints: a QR code inside a black square frame, the name below it. `Anchor.size` and
`Thing.labelSize` are the outer edge of that black frame in metres. The frame is what gives the corners their
accuracy, so a bare QR code from elsewhere is not read.

## The calls

```ts
type Picture = { width: number; height: number; data: Uint8ClampedArray | Uint8Array }   // RGBA, like ImageData

interface CodeHit {
  text: string                      // 'LS1A:kitchen-1'
  kind: 'anchor' | 'thing' | 'other'
  id: string                        // 'kitchen-1'
  corners: [P2, P2, P2, P2]         // top-left, top-right, bottom-right, bottom-left of the black frame, in pixels
  sharp: number                     // 1-sigma of a corner in pixels, from the fit of the edges
}
readCodes(picture: Picture, opts?: { maxSide?: number }): CodeHit[]

makeCode(kind: 'anchor' | 'thing', id: string, sizeMetres: number, name?: string):
  { svg: string; widthMm: number; heightMm: number; text: string }

interface SureLens { lens: Lens; focalDoubt: number; from: 'exif' | 'marks' | 'guess' }   // focalDoubt: relative 1-sigma of fx
lensFromExif(file: ArrayBuffer | Uint8Array, width: number, height: number): SureLens | null
lensGuess(width: number, height: number): SureLens
calibrateLens(views: { width: number; height: number; hits: CodeHit[] }[]): SureLens | null

poseFromMarks(hits: CodeHit[], lens: Lens | SureLens, anchors: Anchor[]): CameraFix
type CameraFix =
  | { ok: true; pose: Pose; doubt: number; turnDoubt: number; used: string[]; pixelError: number; other?: Pose
      cov: number[]; about: Vec3; anchorVar: number }         // the last three are for placeThing
  | { ok: false; why: 'no-known-anchor' | 'too-small' | 'does-not-fit' }

solveAnchors(photos: { id: string; lens: Lens | SureLens; hits: CodeHit[] }[],
  sizes: Record<string, number> | Anchor[], opts?: { cameraHeight?: number }): AnchorMap
interface AnchorMap {
  anchors: Anchor[]                                  // with pose and error (metres, 9 of 10)
  cameras: { id: string; pose: Pose }[]
  thrownOut: { id: string; why: string }[]
  notConnected: string[]
  floor: 'mark-on-floor' | 'guessed-from-camera-height' | 'unknown'
  pixelError: number
  message: string                                    // one sentence for the person
}

placeThing(photo: { lens: Lens | SureLens; hits: CodeHit[] }, house: House, ask:
  | { labelSizes: Record<string, number>; thingId?: string; camera?: KnownCamera }
  | { tap: P2; depth?: number; depthDoubt?: number; surfaces?: Surface[]; cloud?: Cloud; camera?: KnownCamera }):
  | { ok: true; places: { place: Place; thingId?: string }[] }
  | { ok: false; why: 'camera-unknown' | 'no-label' | 'label-size-unknown' | 'nothing-there' }
interface Surface { y: number; outline: [number, number][] }        // a table top: height and outline as [x, z]

buildMatchIndex(keyframes: { id: string; picture: Picture; lens: Lens | SureLens; pose: Pose }[]): MatchIndex
matchPicture(photo: { picture: Picture; lens: Lens | SureLens }, index: MatchIndex, opts?: { maxDoubt?: number }):
  | { known: true; pose: Pose; doubt: number; turnDoubt: number; inliers: number; keyframes: string[]; ... }
  | { known: false; why: 'too-few-features' | 'no-agreement' | 'weak-geometry' }

scaleDepth(depth: DepthMap, hits: CodeHit[], lens: Lens, sizes: Record<string, number>): ScaledDepth | null
depthToCloud(picture: Picture, depth: ScaledDepth, lens: Lens, pose: Pose, step?: number): Cloud
fuseClouds(clouds: Cloud[], cell?: number, minViews?: number): Cloud        // one point per cube of `cell` metres
runDepthModel(picture: Picture, session: DepthSession): Promise<DepthMap>
ortDepthSession(ort, model: string | ArrayBuffer, opts?): Promise<DepthSession>   // ort: onnxruntime-web, loaded by the app

loadScan(file: ArrayBuffer | Uint8Array, kind: 'glb' | 'ply' | 'obj', maxPoints?: number): Cloud
alignByPoints(pairs: { scan: Vec3; house: Vec3 }[]): Alignment | null        // three or more, not on one line
alignByAnchors(seen: { id: string; at: Vec3 }[], anchors: Anchor[]): Alignment | null
applyAlignment(cloud: Cloud, fit: Alignment): Cloud
interface Alignment { pose: Pose; scale: number; error: number }            // house = scale * rot * p + pos
```

Every `doubt` and `error` is a radius in metres that holds the true place 9 times out of 10. That is tested, not
hoped: see "What the tests measured" below.

## One example each

```ts
// 1. Read the marks of a photo (in a worker: ctx.getImageData(...) gives a Picture).
const hits = see.readCodes(picture)                       // [{ text:'LS1A:hall', kind:'anchor', id:'hall', corners, sharp }]

// 2. Print a mark of 12 cm. Put the SVG on a page at its own size in mm: do not let the printer "fit to page".
const { svg, widthMm, heightMm } = see.makeCode('anchor', 'hall', 0.12, 'Hall, by the door')

// 3. The lens. Best first; each says how sure it is. Pass the SureLens on, not only its lens: the doubt travels with it.
const lens = see.lensFromExif(fileBytes, w, h) ?? see.calibrateLens(views) ?? see.lensGuess(w, h)

// 4. Where is the camera?
const fix = see.poseFromMarks(hits, lens, house.anchors)
if (fix.ok) console.log(fix.pose.pos, 'within', fix.doubt, 'm')   // fix.other set: one flat mark, two readings possible

// 5. After the walk: all anchors in one frame, the floor at y = 0.
const map = see.solveAnchors(photos, [{ id: 'hall', name: 'Hall', size: 0.12 }, { id: 'sofa', name: 'Sofa', size: 0.12 }])
house.anchors = map.anchors; show(map.message)   // '... Mark "Shelf" is not connected yet: take a photo that shows it together with another mark.'

// 6. Where is the thing?
const seen = see.placeThing({ lens, hits }, house, { labelSizes: { keys: 0.05 } })   // every thing label in the photo
if (seen.ok) for (const s of seen.places) save(s.thingId, s.place)                   // how: 'label-and-anchor'
const marked = see.placeThing({ lens, hits }, house, { tap: [812, 440] })            // floor, walls, surfaces; how: 'marked-in-photo'

// 7. No mark in the picture.
const index = see.buildMatchIndex(keyframes)              // once per scan, slow; plain arrays, can be stored
const m = see.matchPicture({ picture, lens }, index)
if (!m.known) say('I do not know where this picture was taken.')
else see.placeThing({ lens, hits }, house, { labelSizes, camera: m })                // how: 'label-and-match'

// 8. Depth to a coloured cloud. The model is loaded only after the person asked for it.
const session = await see.ortDepthSession(ort, '/models/depth-small.onnx')
const depth = await see.runDepthModel(picture, session)
const scaled = see.scaleDepth(depth, hits, lens.lens, { hall: 0.12, sofa: 0.12 })   // the marks give the unit
if (scaled && fix.ok) cloud = see.fuseClouds([cloud, see.depthToCloud(picture, scaled, lens.lens, fix.pose)], 0.03)

// 9. A scan from a phone's scanner app.
const scan = see.loadScan(bytes, 'ply')
const fit = see.alignByPoints([{ scan: a, house: A }, { scan: b, house: B }, { scan: c, house: C }])
if (fit) house.scan.mesh = { blob, kind: 'ply', pose: fit.pose, scale: fit.scale }
```

Two options worth using:

- `readCodes(picture, { known: ['LS1A:hall', 'LS1T:keys', ...] })`: the texts of the marks of this house. A mark too
  far away to be read letter by letter is then still recognised as one of them (`hit.matched`), from about twice
  as far. It is never taken for another: in the tests below, not once.
- Read marks on the picture as large as the camera gives it. The search runs on a smaller copy by itself.

`solveAnchors` measures a lens that was only guessed from the walk itself and returns it in `map.lenses`.

## What the tests measured

Truth comes from a renderer in `testing/render.ts`: a furnished room with posters, marks on walls and tables,
known cameras, then blur, noise, dim and uneven light and JPEG-like blocks (the 8 x 8 cosine blocks of JPEG with
its usual table; not a JPEG file). `testing/synth.ts` gives true corners plus noise where no picture is needed.
Run them with `npx vitest run src/see` (25 s); the table with `SEE_TABLE=1 npx vitest run src/see/table.test.ts` (4 min).

| what | result |
|---|---|
| corners of a mark, clean picture | worst 0.05 px off |
| corners, dim + noise + JPEG-like + 45 degrees | worst 0.20 px off; three of three marks read, one upside down |
| camera from one mark, 600 views, 0.6 to 3.5 m | true place inside `doubt` in 97.5 %; median doubt 2.7 % of the distance |
| camera from two marks, lens 4 % unsure, anchors 1 cm unsure | inside `doubt` in 92.8 % |
| small mark head-on at 3 m | both readings named in 58 of 60 (`fix.other`), `doubt` covers both |
| thing label through two anchors | inside `doubt` in 95 %; median error 2.1 cm, median doubt 5.2 cm |
| walk of 32 photos, 6 marks, one spoilt photo | worst anchor 1.1 cm off, 6 of 6 inside their error; floor to 0.8 cm; the spoilt photo thrown out, both unconnected marks named |
| walk with a guessed lens (17 % off) | lens measured to 1.6 %; map 1.3 cm off (rms) |
| lens from 4 slanted views of one mark | median error 0.7 %, inside two sigma in 40 of 40 |
| picture without marks, same room (14) | right 14, wrong 0, silent 0; median error 1.3 cm |
| picture without marks, another room (8) | silent 8, wrong 0 |
| depth with its unit from two marks | worst 3.6 % off (stated 5 %) |

The matching of pictures without marks was only tried on rendered rooms, whose posters are flat and sharp. Real
rooms have less to hold on to; expect more silence there, not more wrong answers: the answer needs 14 points
that agree on one camera.

### Distance, angle and size of one mark against the error of the camera's place

Picture 1600 px wide (66 degrees), blur 0.9 px, noise, JPEG-like blocks, uneven light; one mark alone. Error in cm,
the worse of two tries. `k`: only recognised with `known`. `~`: two readings possible, `doubt` covers both.
`-`: not read.

| mark | angle (deg) | 0.5 m | 1 m | 2 m | 3 m | 4 m | 6 m |
|---|---|---|---|---|---|---|---|
| 5 cm | 0 | 0.7 | 1.0 ~ | - | - | - | - |
| 5 cm | 40 | 0.0 | 0.1 k | - | - | - | - |
| 5 cm | 65 | 0.0 | 0.2 k | - | - | - | - |
| 8 cm | 0 | 0.1 | 0.8 | 6.7 k ~ | 10.4 (1 of 2) k ~ | - | - |
| 8 cm | 40 | 0.0 | 0.0 | 0.7 k | - | - | - |
| 8 cm | 65 | 0.0 | 0.1 k | - | - | - | - |
| 12 cm | 0 | 0.0 | 0.1 | 1.3 | 6.0 k ~ | 66.2 k ~ | - |
| 12 cm | 40 | 0.0 | 0.0 | 0.1 | 0.4 k | 3.6 k ~ | - |
| 12 cm | 65 | 0.0 | 0.0 | 0.3 k | - | - | - |
| 16 cm | 0 | 0.0 | 0.1 | 3.3 | 3.4 | 5.7 k ~ | 26.8 (1 of 2) k ~ |
| 16 cm | 40 | 0.0 | 0.0 | 0.3 | 0.4 k | 1.3 k | - |
| 16 cm | 65 | 0.0 | 0.0 | 0.1 k | 0.3 k | - | - |

True place inside the stated `doubt`: 84 of 84. Taken for another mark: 0. (Before round two it was 74 of 80. The
six misses were all small, far marks: blur makes a black band of two or three pixels look wider, its outer edge moved
out by 0.5 px and the camera came out 2.5 % too near. Now the middle of the band is fitted, which blur does not move.)

What the table says:

- A mark is read letter by letter down to about 2 pixels per module (a mark about 60 px wide), and recognised
  among the known marks down to about 40 px. Below that it is not found at all, which is the safe way to fail.
- The error grows with the square of the distance. One mark seen head-on from far gives two possible places
  (99.8 cm in the table): two marks in the picture, or a view from the side, end that.
- A full phone picture (4032 px, blur 1.3 px) was tried three times, all three only with `known`: 12 cm at 5 m
  head-on: 1.9 cm off, two readings possible; 12 cm at 7.5 m and 40 degrees: 2.2 cm off, but a doubt of metres;
  5 cm at 2.5 m and 40 degrees: 0.1 cm off, doubt 5 cm.

### Advice

- **Anchors: 16 cm** (the black frame). With its white margin it is 19.2 cm wide: the largest that fits an A4 sheet
  on a printer that leaves 5 mm free, one mark per sheet. Print at 100 %, never "fit to page", and measure the frame
  with a ruler once: a printer that scales by 3 % moves everything by 3 %. 12 cm is enough in rooms where nobody
  stands more than 2 m from a wall.
- **Per room: one on every wall and one lying flat** on the floor or a table (the flat one gives the height of the
  floor, exactly instead of guessed from how high the phone is held). In a room of 4 by 5 m that is five. Longer
  walls: one every 3 m. What counts is that every photo shows two marks at once, and none of them from more than
  3 to 4 m.
- **At every door, one mark that both rooms see**, or the rooms cannot be joined into one house.
- **Labels on things: 5 cm**, photographed from an arm's length up to 1 m. 8 cm for things that are photographed
  from across the room.
- Flat and matt: a mark on a curved bottle or behind glossy tape reads badly and measures wrong.

## Round two: lens bending, the depth model, floors

**Lens bending.** A lens puts a point at distance r from the middle (in focal lengths) at r(1 + k1 r²). Phones
straighten their pictures; about 0.02 is left. Not corrected, k1 = 0.02 costs: camera from two marks 1.0 cm to
1.6 cm (median) and the truth inside `doubt` in 88 % instead of 97 %; worst anchor of a walk 1.1 cm to 2.7 cm.
At 0.05: 2.6 cm, 78 %, 5.4 cm. So it is corrected: `solveAnchors` measures focal length and k1 from the walk when
all photos are from one camera and their lens is a `SureLens` (found 0.021 for 0.02, 0.050 for 0.05), and returns the
lens in `map.lenses`. Every call straightens corners with the lens's `k1` and widens `doubt` by its `k1Doubt`
(0.02 when the lens says nothing). With the measured lens: worst anchor 1.0 cm, camera 1.0 cm, inside 98 %.
A lens given as plain numbers is taken as exact and without bending, as before.

**Depth.** Depth Anything V2 Small (Apache-2.0), 8-bit ONNX, on onnxruntime-web 1.31.1 (MIT), wasm, one thread.
Files in `public/see/depth/`, 42 MB in all, loaded by `openDepth()` only when asked for.

| where | load | one picture (518 px wide) | memory |
|---|---|---|---|
| Node 24, wasm | 0.5 s | 2.0 s | 100 MB before, 417 MB at most (whole process) |
| headless Edge, files from a local page | 0.7 s | 1.6 to 1.8 s | not measured (the page's own heap: 7 MB) |

On a rendered room with two 16 cm marks for the unit: depth off by 2.4 % (median), 7.7 % (9 of 10 pixels); the
full-precision model (99 MB) gives 2.3 % and 8.3 %, so nothing is lost; the 19 MB version gives 3.3 % and 10.8 % and
is slower (3.6 s). Six public-domain photographs of rooms (Wikimedia Commons) gave
sensible depth in 1.7 to 3.0 s each. A cloud fused from three views of the rendered room shows floor, table, shelf
and posters in place, with walls about 10 cm thick from the disagreement between views: good as a rough picture
of a room behind the pins, not as a scan.
Run it: `SEE_MODEL=<folder with the .onnx> npx vitest run src/see/depth-model.test.ts`.

**Floors.** `floorOf(room)` is `room.floorY` when present, else `level * (height + 0.3)`.
`measureFloors(rooms, cloud)` fills `floorY` from a scan or a fused cloud (lowest well-filled 2 cm layer inside the
room's outline, within 1 m of the guess). Tested with a room upstairs whose floor is at 3.12 m where the formula says 2.7.

## What is not tested

- Real photographs of marks: every number above is from rendered pictures or from true corners plus noise.
  `docs/real-photo-test.md` is the test with a real phone (one page, ten photos, a tape);
  `node src/see/testing/real-photo.mjs <folder>` turns the photos into a table of errors. The script was run on ten
  rendered photos only.
- `openDepth()` as built into the app by Vite. The same files were loaded from a local page in headless Edge
  (see below), but not through the app's own bundle.
- A fused cloud from real photographs with marks: the real photographs used for depth had no marks, so no unit.
- EXIF was tested on blocks built by the test, not on files from phones.
- GLB: plain positions and colours; no Draco or meshopt compression, no buffers outside the file. PLY: no lists
  inside the vertex element.
