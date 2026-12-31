// The truth for the tests: pictures of a furnished room with marks, from cameras whose place is known.
// A small ray caster over flat rectangles with painted-on patterns, then what a phone does to a picture:
// uneven light, blur, noise and the blocks of JPEG. Not used by the app.
import type { Lens, Pose, Vec3 } from '../../model'
import { markInk, codeModules, markModules, type Picture } from '../codes'
import { add, apply, cross, dot, qrot, ray, rng, scale, sub, unit } from '../math'

export type Colour = [number, number, number]
export interface Rect {
  /** Corner, and the two edges from it. A point is o + s*ex + t*ey with s and t from 0 to 1. */
  o: Vec3; ex: Vec3; ey: Vec3
  paint: (s: number, t: number) => Colour
  /** Fine detail (a mark): always drawn with many rays per pixel. */
  fine?: boolean
}
export interface Scene { rects: Rect[]; sky: Colour }

export interface Shot {
  /** Rays per pixel side where needed (edges and marks). */
  rays?: number
  /** Overall brightness, 1 is normal; 0.25 is a dim room. */
  light?: number
  /** How much darker the right side of the picture is than the left, 0..1. */
  falloff?: number
  /** Gaussian blur, sigma in pixels. */
  blur?: number
  /** Noise, sigma in grey levels. */
  noise?: number
  /** JPEG-like quality 1..100; absent: none. */
  jpeg?: number
  seed?: number
  /** Barrel (below 0) or pincushion (above 0) bending of the lens: a point at distance r from the middle (in focal lengths) lands at r * (1 + k1 * r * r). */
  k1?: number
}

export function render(scene: Scene, cam: Pose, lens: Lens, shot: Shot = {}): { picture: Picture; depth: Float32Array } {
  const { width: w, height: h } = lens
  const n = scene.rects.length
  // per rectangle: normal, and what is needed to get s and t
  const N = scene.rects.map(r => unit(cross(r.ex, r.ey)))
  const iex = scene.rects.map(r => 1 / dot(r.ex, r.ex)), iey = scene.rects.map(r => 1 / dot(r.ey, r.ey))
  const shade = N.map(nv => 0.62 + 0.38 * Math.abs(dot(nv, unit([0.35, 0.85, 0.4]))))
  const dn = new Float64Array(n)
  for (let i = 0; i < n; i++) dn[i] = dot(N[i]!, sub(scene.rects[i]!.o, cam.pos))
  const k1 = shot.k1 ?? 0
  const cast = (u: number, v: number, out: Float32Array, at: number): number => {
    const d = qrot(cam.rot, k1 ? straight(lens, [u, v], k1) : ray(lens, [u, v]))
    let best = Infinity, bi = -1, bs = 0, bt = 0
    for (let i = 0; i < n; i++) {
      const nv = N[i]!
      const den = nv[0] * d[0] + nv[1] * d[1] + nv[2] * d[2]
      if (den > -1e-12 && den < 1e-12) continue
      const t = dn[i]! / den
      if (t <= 1e-6 || t >= best) continue
      const r = scene.rects[i]!
      const px = cam.pos[0] + d[0] * t - r.o[0], py = cam.pos[1] + d[1] * t - r.o[1], pz = cam.pos[2] + d[2] * t - r.o[2]
      const s = (px * r.ex[0] + py * r.ex[1] + pz * r.ex[2]) * iex[i]!
      if (s < 0 || s > 1) continue
      const tt = (px * r.ey[0] + py * r.ey[1] + pz * r.ey[2]) * iey[i]!
      if (tt < 0 || tt > 1) continue
      best = t; bi = i; bs = s; bt = tt
    }
    if (bi < 0) { out[at] = scene.sky[0]; out[at + 1] = scene.sky[1]; out[at + 2] = scene.sky[2]; lastDepth = 0; return -1 }
    const c = scene.rects[bi]!.paint(bs, bt), k = shade[bi]!
    out[at] = c[0] * k; out[at + 1] = c[1] * k; out[at + 2] = c[2] * k
    lastDepth = best                                      // the ray has depth 1 along the camera's view, so t is the depth
    return bi
  }
  let lastDepth = 0
  const img = new Float32Array(w * h * 3), ids = new Int16Array(w * h), depth = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    ids[y * w + x] = cast(x + 0.5, y + 0.5, img, (y * w + x) * 3)
    depth[y * w + x] = lastDepth
  }
  const rays = shot.rays ?? 4
  if (rays > 1) {
    const tmp = new Float32Array(3)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const id = ids[y * w + x]!
      let need = id >= 0 && scene.rects[id]!.fine === true
      if (!need) {
        for (let dy = -1; dy <= 1 && !need; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          if (ids[yy * w + xx] !== id) { need = true; break }
        }
      }
      if (!need) continue
      let r = 0, g = 0, b = 0
      for (let j = 0; j < rays; j++) for (let i = 0; i < rays; i++) {
        cast(x + (i + 0.5) / rays, y + (j + 0.5) / rays, tmp, 0)
        r += tmp[0]!; g += tmp[1]!; b += tmp[2]!
      }
      const o = (y * w + x) * 3, q = 1 / (rays * rays)
      img[o] = r * q; img[o + 1] = g * q; img[o + 2] = b * q
    }
  }
  return { picture: develop(img, w, h, shot), depth }
}

/** Direction of a pixel of a bent picture: the bending is undone by a few rounds of guessing. */
export function straight(lens: Lens, p: [number, number], k1: number): Vec3 {
  const xd = (p[0] - lens.cx) / lens.fx, yd = -(p[1] - lens.cy) / lens.fy
  let x = xd, y = yd
  for (let i = 0; i < 8; i++) { const s = 1 + k1 * (x * x + y * y); x = xd / s; y = yd / s }
  return [x, y, -1]
}
/** Where a straight pixel lands in the bent picture. */
export function bend(lens: Lens, p: [number, number], k1: number): [number, number] {
  const x = (p[0] - lens.cx) / lens.fx, y = (p[1] - lens.cy) / lens.fy, s = 1 + k1 * (x * x + y * y)
  return [lens.cx + lens.fx * x * s, lens.cy + lens.fy * y * s]
}

/** Light, blur, noise, JPEG blocks; then bytes. */
export function develop(img: Float32Array, w: number, h: number, shot: Shot): Picture {
  const light = shot.light ?? 1, fall = shot.falloff ?? 0
  if (light !== 1 || fall !== 0) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = light * (1 - fall * x / w)
      const o = (y * w + x) * 3
      img[o]! *= k; img[o + 1]! *= k; img[o + 2]! *= k
    }
  }
  if (shot.blur && shot.blur > 0.05) blur(img, w, h, shot.blur)
  if (shot.noise) {
    const r = rng((shot.seed ?? 1) * 7919 + 13)
    for (let i = 0; i < img.length; i++) img[i]! += r.gauss() * shot.noise
  }
  if (shot.jpeg !== undefined) jpegBlocks(img, w, h, shot.jpeg)
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0, j = 0; i < w * h; i++, j += 4) { data[j] = img[i * 3]!; data[j + 1] = img[i * 3 + 1]!; data[j + 2] = img[i * 3 + 2]!; data[j + 3] = 255 }
  return { width: w, height: h, data }
}

function blur(img: Float32Array, w: number, h: number, sigma: number): void {
  const rad = Math.ceil(sigma * 3), k = new Float32Array(2 * rad + 1)
  let sum = 0
  for (let i = -rad; i <= rad; i++) { k[i + rad] = Math.exp(-i * i / (2 * sigma * sigma)); sum += k[i + rad]! }
  for (let i = 0; i < k.length; i++) k[i]! /= sum
  const tmp = new Float32Array(img.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0
    for (let i = -rad; i <= rad; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)); s += img[(y * w + xx) * 3 + c]! * k[i + rad]! }
    tmp[(y * w + x) * 3 + c] = s
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0
    for (let i = -rad; i <= rad; i++) { const yy = Math.min(h - 1, Math.max(0, y + i)); s += tmp[(yy * w + x) * 3 + c]! * k[i + rad]! }
    img[(y * w + x) * 3 + c] = s
  }
}

const QTABLE = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
/** What JPEG does to a picture: every 8x8 block is turned into waves, the waves are rounded, and turned back. */
function jpegBlocks(img: Float32Array, w: number, h: number, quality: number): void {
  const q = quality < 50 ? 5000 / Math.max(1, quality) : 200 - 2 * quality
  const table = QTABLE.map(v => Math.max(1, Math.round((v * q + 50) / 100)))
  const C = new Float64Array(64)
  for (let k = 0; k < 8; k++) for (let i = 0; i < 8; i++) C[k * 8 + i] = (k === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos((2 * i + 1) * k * Math.PI / 16)
  const blk = new Float64Array(64), tmp = new Float64Array(64)
  for (let c = 0; c < 3; c++) for (let by = 0; by + 8 <= h; by += 8) for (let bx = 0; bx + 8 <= w; bx += 8) {
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) blk[j * 8 + i] = img[((by + j) * w + bx + i) * 3 + c]! - 128
    for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) { let s = 0; for (let i = 0; i < 8; i++) s += C[k * 8 + i]! * blk[j * 8 + i]!; tmp[j * 8 + k] = s }
    for (let k2 = 0; k2 < 8; k2++) for (let k = 0; k < 8; k++) { let s = 0; for (let j = 0; j < 8; j++) s += C[k2 * 8 + j]! * tmp[j * 8 + k]!; blk[k2 * 8 + k] = Math.round(s / table[k2 * 8 + k]!) * table[k2 * 8 + k]! }
    for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) { let s = 0; for (let k2 = 0; k2 < 8; k2++) s += C[k2 * 8 + j]! * blk[k2 * 8 + k]!; tmp[j * 8 + k] = s }
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { let s = 0; for (let k = 0; k < 8; k++) s += C[k * 8 + i]! * tmp[j * 8 + k]!; img[((by + j) * w + bx + i) * 3 + c] = s + 128 }
  }
}

// ------------------------------------------------------------------ patterns

const hash = (x: number, y: number, seed: number): number => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function cloudy(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy)
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed), c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed)
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy
}
/** A plain surface with soft stains: `size` is the rectangle in metres. */
export function plain(base: Colour, seed: number, size: [number, number], amount = 18): Rect['paint'] {
  return (s, t) => {
    const x = s * size[0], y = t * size[1]
    const v = (cloudy(x * 3, y * 3, seed) - 0.5) * amount + (cloudy(x * 14, y * 14, seed + 1) - 0.5) * amount * 0.6
    return [base[0] + v, base[1] + v, base[2] + v]
  }
}
/** Tiles or boards. */
export function tiles(a: Colour, b: Colour, seed: number, size: [number, number], cell: number): Rect['paint'] {
  return (s, t) => {
    const x = s * size[0] / cell, y = t * size[1] / cell
    const xi = Math.floor(x), yi = Math.floor(y)
    const k = hash(xi, yi, seed) * 0.5 + ((xi + yi) & 1) * 0.5
    const joint = Math.min(x - xi, 1 - (x - xi), y - yi, 1 - (y - yi)) < 0.03 ? 0.6 : 1
    return [(a[0] + (b[0] - a[0]) * k) * joint, (a[1] + (b[1] - a[1]) * k) * joint, (a[2] + (b[2] - a[2]) * k) * joint]
  }
}
/** Many coloured rectangles on top of each other: books, posters, clutter. Rich in corners. */
export function clutter(base: Colour, seed: number, count: number): Rect['paint'] {
  const r = rng(seed)
  const boxes = Array.from({ length: count }, () => {
    const w = r.range(0.04, 0.3), h = r.range(0.04, 0.3)
    return { x: r.range(0, 1 - w), y: r.range(0, 1 - h), w, h, c: [r.range(20, 240), r.range(20, 240), r.range(20, 240)] as Colour }
  })
  return (s, t) => {
    for (let i = boxes.length - 1; i >= 0; i--) { const b = boxes[i]!; if (s >= b.x && s <= b.x + b.w && t >= b.y && t <= b.y + b.h) return b.c }
    return base
  }
}

// ------------------------------------------------------------------ scenes

/** A box of furniture standing on the floor: five faces. `at` is the middle of its foot. */
export function furniture(at: Vec3, size: Vec3, turn: number, paint: (face: number) => Rect['paint']): Rect[] {
  const c = Math.cos(turn), s = Math.sin(turn)
  const X: Vec3 = [c * size[0], 0, -s * size[0]], Z: Vec3 = [s * size[2], 0, c * size[2]], Y: Vec3 = [0, size[1], 0]
  const o = sub(sub(at, scale(X, 0.5)), scale(Z, 0.5))
  return [
    { o: add(o, Y), ex: X, ey: Z, paint: paint(0) },                       // top
    { o: add(add(o, Y), Z), ex: X, ey: scale(Y, -1), paint: paint(1) },    // front
    { o: add(add(o, Y), X), ex: scale(X, -1), ey: scale(Y, -1), paint: paint(2) }, // back
    { o: add(o, Y), ex: Z, ey: scale(Y, -1), paint: paint(3) },            // left
    { o: add(add(add(o, Y), X), Z), ex: scale(Z, -1), ey: scale(Y, -1), paint: paint(4) }, // right
  ]
}

export interface RoomPlan { width: number; depth: number; height: number; seed: number }
/** A furnished room. Floor from (0,0,0) to (width,0,depth). */
export function room(plan: RoomPlan): Scene {
  const { width: W, depth: D, height: H, seed } = plan
  const r = rng(seed)
  const wall = (): Colour => { const v = r.range(175, 225); return [v, v - r.range(0, 12), v - r.range(0, 25)] }
  const rects: Rect[] = [
    { o: [0, 0, 0], ex: [W, 0, 0], ey: [0, 0, D], paint: tiles([150, 120, 90], [185, 150, 110], seed + 1, [W, D], 0.32) },
    { o: [0, H, 0], ex: [W, 0, 0], ey: [0, 0, D], paint: plain([232, 232, 228], seed + 2, [W, D], 8) },
    { o: [0, H, 0], ex: [W, 0, 0], ey: [0, -H, 0], paint: plain(wall(), seed + 3, [W, H]) },          // far wall, z = 0, faces +z
    { o: [W, H, D], ex: [-W, 0, 0], ey: [0, -H, 0], paint: plain(wall(), seed + 4, [W, H]) },         // near wall, z = D
    { o: [0, H, D], ex: [0, 0, -D], ey: [0, -H, 0], paint: plain(wall(), seed + 5, [D, H]) },         // left wall, x = 0
    { o: [W, H, 0], ex: [0, 0, D], ey: [0, -H, 0], paint: plain(wall(), seed + 6, [D, H]) },          // right wall, x = W
  ]
  // posters and shelves on the walls
  const poster = (o: Vec3, ex: Vec3, ey: Vec3, s: number) => rects.push({ o, ex, ey, paint: clutter([r.range(60, 220), r.range(60, 220), r.range(60, 220)], s, 26) })
  for (let i = 0; i < 3; i++) { const x = r.range(0.3, W - 1.3), y = r.range(1.1, H - 0.4), w = r.range(0.5, 1), h = r.range(0.4, 0.8); poster([x, y + h / 2, 0.012], [w, 0, 0], [0, -h, 0], seed + 20 + i) }
  for (let i = 0; i < 2; i++) { const x = r.range(1.3, W - 0.3), y = r.range(1.1, H - 0.4), w = r.range(0.5, 1), h = r.range(0.4, 0.8); poster([x, y + h / 2, D - 0.012], [-w, 0, 0], [0, -h, 0], seed + 30 + i) }
  for (let i = 0; i < 2; i++) { const z = r.range(1.3, D - 0.3), y = r.range(1.1, H - 0.4), w = r.range(0.5, 1), h = r.range(0.4, 0.8); poster([0.012, y + h / 2, z], [0, 0, -w], [0, -h, 0], seed + 40 + i) }
  for (let i = 0; i < 2; i++) { const z = r.range(0.3, D - 1.3), y = r.range(1.1, H - 0.4), w = r.range(0.5, 1), h = r.range(0.4, 0.8); poster([W - 0.012, y + h / 2, z], [0, 0, w], [0, -h, 0], seed + 50 + i) }
  // furniture
  const wood = (s: number) => (face: number) => face === 0 ? plain([150, 105, 70], s, [1, 1], 40) : clutter([120, 85, 55], s + face, 14)
  rects.push(...furniture([W * 0.5, 0, D * 0.55], [1.4, 0.74, 0.8], 0.2, wood(seed + 60)))                       // table
  rects.push(...furniture([0.25, 0, D * 0.35], [0.4, 1.8, 1.0], 0, s => clutter([90, 70, 50], seed + 70 + s, 40))) // shelf
  rects.push(...furniture([W - 0.5, 0, D * 0.7], [0.9, 0.8, 1.9], 0, s => clutter([70, 90, 120], seed + 80 + s, 10))) // sofa
  rects.push(...furniture([W * 0.7, 0, 0.3], [1.2, 0.9, 0.5], 0, s => clutter([200, 200, 190], seed + 90 + s, 18))) // sideboard
  return { rects, sky: [30, 30, 30] }
}

/**
 * Sticks a printed mark into the scene. The pose and size are those of the mark (black frame). Put the pose a
 * millimetre or more in front of the surface behind it, or the two fight for the same place.
 */
export function stick(scene: Scene, text: string, pose: Pose, size: number, paper: Colour = [236, 236, 232], ink: Colour = [22, 22, 24]): void {
  const m = size / markModules(codeModules(text).n)
  const margin = 3 * m
  const sheet = size + 2 * margin
  const dark = markInk(text)
  scene.rects.push({
    o: apply(pose, [-sheet / 2, sheet / 2, 0]),
    ex: qrot(pose.rot, [sheet, 0, 0]), ey: qrot(pose.rot, [0, -sheet, 0]),
    paint: (s, t) => dark((s * sheet - margin) / size, (t * sheet - margin) / size) ? ink : paper,
    fine: true,
  })
}

/** Camera pose that stands at `eye` and looks at `target`, the picture upright but rolled by `roll` radians. */
export function lookAt(eye: Vec3, target: Vec3, roll = 0): Pose {
  const f = unit(sub(target, eye))
  let right = unit(cross(f, [0, 1, 0]))
  if (!Number.isFinite(right[0]) || Math.hypot(...right) < 0.5) right = [1, 0, 0]
  let up = cross(right, f)
  const c = Math.cos(roll), s = Math.sin(roll)
  const r2 = add(scale(right, c), scale(up, s))
  up = add(scale(up, c), scale(right, -s))
  right = r2
  const back = scale(f, -1)
  // columns: right, up, back
  const m = [right[0], up[0], back[0], right[1], up[1], back[1], right[2], up[2], back[2]]
  return { pos: eye, rot: matQ(m) }
}
function matQ(m: number[]): [number, number, number, number] {
  const t = m[0]! + m[4]! + m[8]!
  let q: [number, number, number, number]
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(m[7]! - m[5]!) / s, (m[2]! - m[6]!) / s, (m[3]! - m[1]!) / s, s / 4] }
  else if (m[0]! > m[4]! && m[0]! > m[8]!) { const s = Math.sqrt(1 + m[0]! - m[4]! - m[8]!) * 2; q = [s / 4, (m[1]! + m[3]!) / s, (m[2]! + m[6]!) / s, (m[7]! - m[5]!) / s] }
  else if (m[4]! > m[8]!) { const s = Math.sqrt(1 + m[4]! - m[0]! - m[8]!) * 2; q = [(m[1]! + m[3]!) / s, s / 4, (m[5]! + m[7]!) / s, (m[2]! - m[6]!) / s] }
  else { const s = Math.sqrt(1 + m[8]! - m[0]! - m[4]!) * 2; q = [(m[2]! + m[6]!) / s, (m[5]! + m[7]!) / s, s / 4, (m[3]! - m[1]!) / s] }
  const n = Math.hypot(...q)
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

export const phoneLens = (width: number, height: number, hfovDeg = 66): Lens => {
  const f = 0.5 * width / Math.tan(hfovDeg * Math.PI / 360)
  return { width, height, fx: f, fy: f, cx: width / 2, cy: height / 2 }
}
