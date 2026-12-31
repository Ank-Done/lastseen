// Depth to a coloured cloud of points. A small depth model in the browser gives depth without a unit; the marks in
// the same picture give the unit. Clouds of many keyframes are fused into one and thinned.
import type { Lens, Pose } from '../model'
import type { CodeHit, Picture } from './codes'
import { apply, project } from './math'
import { markCorners, squarePose } from './pose'

export interface Cloud { count: number; /** x, y, z per point, metres. */ positions: Float32Array; /** r, g, b per point. */ colours: Uint8Array }
/** What a depth model gives: 'inverse' is larger for nearer (most models), 'metric' is a distance up to one factor. */
export interface DepthMap { width: number; height: number; data: Float32Array; kind: 'inverse' | 'metric' }
/** Depth in metres along the view; 0 where unknown. `doubt`: relative 1-sigma. */
export interface ScaledDepth { width: number; height: number; z: Float32Array; doubt: number; from: 'two-depths' | 'one-depth' }

/**
 * Gives a depth map its unit from the marks in the same picture (their sizes are known, so their distances are).
 * Marks at clearly different distances fix both numbers of an inverse-depth map; otherwise only the factor is fixed
 * and the doubt is larger. Null without any mark of known size.
 */
export function scaleDepth(depth: DepthMap, hits: CodeHit[], lens: Lens, sizes: Record<string, number>): ScaledDepth | null {
  const d: number[] = [], z: number[] = []
  const sx = depth.width / lens.width, sy = depth.height / lens.height
  const at = (u: number, v: number): number => {
    const x = Math.min(depth.width - 1, Math.max(0, Math.floor(u * sx))), y = Math.min(depth.height - 1, Math.max(0, Math.floor(v * sy)))
    return depth.data[y * depth.width + x]!
  }
  for (const h of hits) {
    const size = sizes[h.id]
    if (!(size! > 0)) continue
    const sq = squarePose(h.corners, lens, size!, Math.max(0.3, h.sharp))
    if (!sq) continue
    const pts = markCorners(size! * 0.7)
    pts.push([0, 0, 0])
    for (const p of pts) {
      const pc = apply(sq.pose, p), uv = project(lens, pc)
      if (!uv) continue
      const v = at(uv[0], uv[1])
      if (Number.isFinite(v) && v > 0) { d.push(v); z.push(-pc[2]) }
    }
  }
  if (d.length < 3) return null
  const n = d.length
  let a = 0, b = 0, from: ScaledDepth['from'] = 'one-depth'
  const zmin = Math.min(...z), zmax = Math.max(...z)
  if (depth.kind === 'metric') {
    let s = 0, t = 0
    for (let i = 0; i < n; i++) { s += d[i]! * z[i]!; t += d[i]! * d[i]! }
    a = s / t
    if (zmax > zmin * 1.25) from = 'two-depths'
  } else {
    const y = z.map(v => 1 / v)
    if (zmax > zmin * 1.25) {
      let sd = 0, sy2 = 0, sdd = 0, sdy = 0
      for (let i = 0; i < n; i++) { sd += d[i]!; sy2 += y[i]!; sdd += d[i]! * d[i]!; sdy += d[i]! * y[i]! }
      const den = n * sdd - sd * sd
      if (Math.abs(den) > 1e-12) { a = (n * sdy - sd * sy2) / den; b = (sy2 - a * sd) / n; from = 'two-depths' }
    }
    if (from === 'one-depth' || !(a > 0)) {
      let s = 0, t = 0
      for (let i = 0; i < n; i++) { s += d[i]! * y[i]!; t += d[i]! * d[i]! }
      a = s / t; b = 0; from = 'one-depth'
    }
  }
  if (!(a > 0)) return null
  const zOf = (v: number): number => {
    if (!(v > 0)) return 0
    if (depth.kind === 'metric') return a * v
    const inv = a * v + b
    return inv > 0.04 ? 1 / inv : 0                     // nothing farther than 25 m indoors
  }
  let err = 0
  for (let i = 0; i < n; i++) { const e = zOf(d[i]!) / z[i]! - 1; err += e * e }
  const fitDoubt = Math.sqrt(err / n)
  const out = new Float32Array(depth.width * depth.height)
  for (let i = 0; i < out.length; i++) out[i] = zOf(depth.data[i]!)
  return { width: depth.width, height: depth.height, z: out, doubt: Math.max(fitDoubt * 1.5, from === 'two-depths' ? 0.05 : 0.15), from }
}

/** Points of one picture in the house frame, one for every `step` pixels. Points on the edge between near and far are left out. */
export function depthToCloud(picture: Picture, depth: ScaledDepth, lens: Lens, pose: Pose, step = 4): Cloud {
  const pos: number[] = [], col: number[] = []
  const sx = depth.width / picture.width, sy = depth.height / picture.height
  const kx = lens.width / picture.width, ky = lens.height / picture.height
  const zAt = (x: number, y: number) => depth.z[Math.min(depth.height - 1, Math.max(0, y)) * depth.width + Math.min(depth.width - 1, Math.max(0, x))]!
  const reach = Math.max(1, Math.round(step * sx))
  for (let v = step >> 1; v < picture.height; v += step) for (let u = step >> 1; u < picture.width; u += step) {
    const dx = Math.floor((u + 0.5) * sx), dy = Math.floor((v + 0.5) * sy)
    const z = zAt(dx, dy)
    if (!(z > 0)) continue
    const lim = z * 0.06
    if (Math.abs(zAt(dx - reach, dy) - z) > lim || Math.abs(zAt(dx + reach, dy) - z) > lim || Math.abs(zAt(dx, dy - reach) - z) > lim || Math.abs(zAt(dx, dy + reach) - z) > lim) continue
    const p = apply(pose, [((u + 0.5) * kx - lens.cx) / lens.fx * z, -((v + 0.5) * ky - lens.cy) / lens.fy * z, -z])
    pos.push(p[0], p[1], p[2])
    const i = (v * picture.width + u) * 4
    col.push(picture.data[i]!, picture.data[i + 1]!, picture.data[i + 2]!)
  }
  return { count: pos.length / 3, positions: Float32Array.from(pos), colours: Uint8Array.from(col) }
}

/**
 * One cloud from many: one point per cube of `cell` metres, the mean of what fell into it.
 * With `minViews` above 1, cubes that only one cloud filled are dropped (lone mistakes of the depth model).
 */
export function fuseClouds(clouds: Cloud[], cell = 0.03, minViews = 1): Cloud {
  const index = new Map<number, number>()
  const sum: number[] = [], seenBy: number[] = [], last: number[] = []
  const OFF = 65536, MUL = 131072
  clouds.forEach((c, ci) => {
    for (let i = 0; i < c.count; i++) {
      const x = c.positions[i * 3]!, y = c.positions[i * 3 + 1]!, z = c.positions[i * 3 + 2]!
      const ix = Math.floor(x / cell) + OFF, iy = Math.floor(y / cell) + OFF, iz = Math.floor(z / cell) + OFF
      if (ix < 0 || iy < 0 || iz < 0 || ix >= MUL || iy >= MUL || iz >= MUL) continue
      const key = (ix * MUL + iy) * MUL + iz
      let k = index.get(key)
      if (k === undefined) { k = seenBy.length; index.set(key, k); sum.push(0, 0, 0, 0, 0, 0, 0); seenBy.push(0); last.push(-1) }
      const o = k * 7
      sum[o]! += x; sum[o + 1]! += y; sum[o + 2]! += z
      sum[o + 3]! += c.colours[i * 3]!; sum[o + 4]! += c.colours[i * 3 + 1]!; sum[o + 5]! += c.colours[i * 3 + 2]!
      sum[o + 6]!++
      if (last[k] !== ci) { last[k] = ci; seenBy[k]!++ }
    }
  })
  const keep: number[] = []
  for (let k = 0; k < seenBy.length; k++) if (seenBy[k]! >= minViews) keep.push(k)
  const positions = new Float32Array(keep.length * 3), colours = new Uint8Array(keep.length * 3)
  keep.forEach((k, j) => {
    const o = k * 7, n = sum[o + 6]!
    positions[j * 3] = sum[o]! / n; positions[j * 3 + 1] = sum[o + 1]! / n; positions[j * 3 + 2] = sum[o + 2]! / n
    colours[j * 3] = sum[o + 3]! / n; colours[j * 3 + 1] = sum[o + 4]! / n; colours[j * 3 + 2] = sum[o + 5]! / n
  })
  return { count: keep.length, positions, colours }
}

/** What runs the depth model. The app makes it (see `ortDepthSession`), and only after the person asked for depth. */
export interface DepthSession {
  kind: DepthMap['kind']
  /** Longest side of the model's input in pixels (default 518). Sides are multiples of 14. */
  size?: number
  /** `input`: red, green, blue planes (one after the other), normalised as the usual vision models expect. */
  run(input: Float32Array, width: number, height: number): Promise<{ data: Float32Array | ArrayLike<number>; width: number; height: number }>
}

/** Shrinks the picture to the model's size, runs the model, returns its depth map (without a unit). */
export async function runDepthModel(picture: Picture, session: DepthSession): Promise<DepthMap> {
  const long = session.size ?? 518
  const k = long / Math.max(picture.width, picture.height)
  const w = Math.max(14, Math.round(picture.width * k / 14) * 14), h = Math.max(14, Math.round(picture.height * k / 14) * 14)
  const input = new Float32Array(3 * w * h)
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // mean of the source pixels that fall into this one
    const x0 = Math.floor(x * picture.width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * picture.width / w))
    const y0 = Math.floor(y * picture.height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * picture.height / h))
    let r = 0, g = 0, b = 0, n = 0
    for (let yy = y0; yy < y1 && yy < picture.height; yy++) for (let xx = x0; xx < x1 && xx < picture.width; xx++) {
      const i = (yy * picture.width + xx) * 4
      r += picture.data[i]!; g += picture.data[i + 1]!; b += picture.data[i + 2]!; n++
    }
    const o = y * w + x
    input[o] = (r / n / 255 - mean[0]!) / std[0]!
    input[w * h + o] = (g / n / 255 - mean[1]!) / std[1]!
    input[2 * w * h + o] = (b / n / 255 - mean[2]!) / std[2]!
  }
  const out = await session.run(input, w, h)
  const data = out.data instanceof Float32Array ? out.data : Float32Array.from(out.data)
  if (data.length !== out.width * out.height) throw new Error('depth model: the output does not have the size it says')
  return { width: out.width, height: out.height, data, kind: session.kind }
}

/** The part of onnxruntime-web that is used here, so that this file needs no dependency. */
export interface OrtLike {
  InferenceSession: { create(model: string | ArrayBuffer | Uint8Array, options?: object): Promise<{ inputNames: readonly string[]; outputNames: readonly string[]; run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown; dims: readonly number[] }>> }> }
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown
}
/**
 * A depth session on onnxruntime-web: WebGPU where there is one, otherwise wasm. `ort` is the library, loaded by the
 * app when the person asks for depth; `model` is the address (same origin, no CDN) or the bytes of an ONNX depth model
 * with one picture as input and one map as output, for example Depth Anything V2 Small (Apache-2.0; the Base and
 * Large versions of that model do not allow commercial use).
 */
export async function ortDepthSession(ort: OrtLike, model: string | ArrayBuffer | Uint8Array, opts: { kind?: DepthMap['kind']; size?: number; providers?: string[] } = {}): Promise<DepthSession> {
  const s = await ort.InferenceSession.create(model, { executionProviders: opts.providers ?? ['wasm'] })
  return {
    kind: opts.kind ?? 'inverse', size: opts.size,
    async run(input, width, height) {
      const out = await s.run({ [s.inputNames[0]!]: new ort.Tensor('float32', input, [1, 3, height, width]) })
      const t = out[s.outputNames[0]!]!
      return { data: t.data as Float32Array, width: t.dims[t.dims.length - 1]!, height: t.dims[t.dims.length - 2]! }
    },
  }
}

/** Where the site serves the depth files (copied to public/see/depth): the model and the wasm of onnxruntime-web. */
export const DEPTH_FILES = { base: typeof document === 'undefined' ? '/see/depth/' : new URL('see/depth/', document.baseURI).href, model: 'depth-anything-v2-small-q8.onnx', megabytes: 42 }

/**
 * Loads the depth model from our own site: 42 MB, so only when the person asks for depth. Nothing of it is in the
 * app's first load: the library is imported here, on the call. One thread, so that the site needs no special headers.
 * Measured on wasm: about 2 s a picture, about 420 MB of memory while it runs.
 */
export async function openDepth(base: string = DEPTH_FILES.base): Promise<DepthSession> {
  const ort = await import('onnxruntime-web/wasm') as unknown as OrtLike & { env: { wasm: { wasmPaths?: string; numThreads?: number } } }
  ort.env.wasm.wasmPaths = base
  ort.env.wasm.numThreads = 1
  return ortDepthSession(ort, base + DEPTH_FILES.model)
}
