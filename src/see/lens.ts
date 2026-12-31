// The lens: how many pixels wide is one unit of view? Three ways, best first, each saying how sure it is.
import type { Lens } from '../model'
import type { CodeHit } from './codes'
import { squarePose, type SureLens } from './pose'

const centred = (width: number, height: number, f: number): Lens => ({ width, height, fx: f, fy: f, cx: width / 2, cy: height / 2 })

/**
 * A sane default: the main camera of a phone (about 26 mm in small-picture terms). Wide and tele cameras differ by
 * far more than the doubt given here covers, so prefer EXIF or `calibrateLens`.
 */
export function lensGuess(width: number, height: number): SureLens {
  const diag = Math.hypot(width, height)
  return { lens: centred(width, height, diag * 26 / 43.27), focalDoubt: 0.15, from: 'guess' }
}

/**
 * From the EXIF block of a JPEG file. `width` and `height` are those of the picture as it will be measured (it may
 * have been scaled down, but not cut). Null when the file says nothing usable.
 */
export function lensFromExif(file: ArrayBuffer | Uint8Array, width: number, height: number): SureLens | null {
  const b = file instanceof Uint8Array ? file : new Uint8Array(file)
  const tags = readExif(b)
  if (!tags) return null
  const diag = Math.hypot(width, height)
  const zoom = tags.zoom && tags.zoom > 1 ? tags.zoom : 1
  if (tags.f35 && tags.f35 > 5 && tags.f35 < 1200) {
    // "35 mm equivalent" compares picture diagonals; phones write it as a whole number, and most already include digital zoom
    return { lens: centred(width, height, diag * tags.f35 / 43.27), focalDoubt: Math.max(0.03, 0.6 / tags.f35), from: 'exif' }
  }
  if (tags.focal && tags.planeRes && tags.pixelsWide) {
    const unitMm = tags.planeUnit === 3 ? 10 : tags.planeUnit === 4 ? 1 : 25.4
    const fpx = tags.focal * tags.planeRes / unitMm                      // pixels of the original picture
    const k = Math.max(width, height) / tags.pixelsWide
    const f = fpx * k * zoom
    if (f > 0.2 * diag && f < 20 * diag) return { lens: centred(width, height, f), focalDoubt: 0.05, from: 'exif' }
  }
  return null
}

interface ExifTags { f35?: number; focal?: number; planeRes?: number; planeUnit?: number; pixelsWide?: number; zoom?: number }
function readExif(b: Uint8Array): ExifTags | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  let p = 2
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null
    const marker = b[p + 1]!, len = (b[p + 2]! << 8) | b[p + 3]!
    if (marker === 0xda || len < 2) return null
    if (marker === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) {
      return readTiff(b.subarray(p + 10, p + 2 + len))
    }
    p += 2 + len
  }
  return null
}
function readTiff(t: Uint8Array): ExifTags | null {
  if (t.length < 8) return null
  const le = t[0] === 0x49
  const u16 = (o: number) => o + 2 <= t.length ? (le ? t[o]! | (t[o + 1]! << 8) : (t[o]! << 8) | t[o + 1]!) : 0
  const u32 = (o: number) => o + 4 <= t.length ? (le ? (t[o]! | (t[o + 1]! << 8) | (t[o + 2]! << 16) | (t[o + 3]! << 24)) >>> 0 : ((t[o]! << 24) | (t[o + 1]! << 16) | (t[o + 2]! << 8) | t[o + 3]!) >>> 0) : 0
  if (u16(2) !== 42) return null
  const out: ExifTags = {}
  const value = (o: number): number | undefined => {
    const type = u16(o + 2)
    if (type === 3) return u16(o + 8)
    if (type === 4) return u32(o + 8)
    if (type === 5) { const at = u32(o + 8); const den = u32(at + 4); return den ? u32(at) / den : undefined }
    return undefined
  }
  const walk = (ifd: number, depth: number) => {
    if (!ifd || ifd + 2 > t.length) return
    const n = u16(ifd)
    for (let i = 0; i < n && i < 400; i++) {
      const o = ifd + 2 + i * 12
      if (o + 12 > t.length) return
      const tag = u16(o)
      if (tag === 0x8769 && depth === 0) walk(u32(o + 8), 1)
      else if (tag === 0xa405) out.f35 = value(o)
      else if (tag === 0x920a) out.focal = value(o)
      else if (tag === 0xa20e) out.planeRes = value(o)
      else if (tag === 0xa210) out.planeUnit = value(o)
      else if (tag === 0xa002) out.pixelsWide = Math.max(out.pixelsWide ?? 0, value(o) ?? 0)
      else if (tag === 0xa003) out.pixelsWide = Math.max(out.pixelsWide ?? 0, value(o) ?? 0)
      else if (tag === 0xa404) out.zoom = value(o)
    }
  }
  walk(u32(4), 0)
  return out
}

/**
 * Finds the focal length from a few pictures of the marks, without a table or a chessboard: a square seen at a
 * slant only looks right for one focal length. It needs marks seen large and at an angle (30 degrees or more); marks
 * seen head-on say nothing. All pictures must come from the same camera at the same zoom and have the same size.
 * Null when the pictures cannot tell (then use `lensGuess`).
 */
export function calibrateLens(views: { width: number; height: number; hits: CodeHit[] }[]): SureLens | null {
  const first = views[0]
  if (!first) return null
  const { width, height } = first
  const marks: { corners: CodeHit['corners']; sharp: number }[] = []
  for (const v of views) {
    if (v.width !== width || v.height !== height) continue
    for (const h of v.hits) {
      const c = h.corners
      const side = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1])
      if (side > 40) marks.push({ corners: h.corners, sharp: h.sharp })
    }
  }
  if (marks.length < 3) return null
  const diag = Math.hypot(width, height)
  // the size of the mark does not matter for this: any size gives the same picture
  const cost = (f: number): number => {
    const lens = centred(width, height, f)
    let s = 0
    for (const m of marks) {
      const sq = squarePose(m.corners, lens, 1)
      if (!sq) { s += 1e6; continue }
      s += sq.rms * sq.rms * 8
    }
    return s
  }
  // coarse search on a log scale, then a golden section search
  let bestF = 0, bestC = Infinity
  const lo = 0.25 * diag, hi = 4 * diag
  for (let i = 0; i <= 40; i++) { const f = lo * Math.pow(hi / lo, i / 40); const c = cost(f); if (c < bestC) { bestC = c; bestF = f } }
  if (bestF <= lo * 1.01 || bestF >= hi * 0.99) return null
  let a = bestF / 1.12, b = bestF * 1.12
  const g = (Math.sqrt(5) - 1) / 2
  let x1 = b - g * (b - a), x2 = a + g * (b - a), c1 = cost(x1), c2 = cost(x2)
  for (let i = 0; i < 40; i++) {
    if (c1 < c2) { b = x2; x2 = x1; c2 = c1; x1 = b - g * (b - a); c1 = cost(x1) }
    else { a = x1; x1 = x2; c1 = c2; x2 = a + g * (b - a); c2 = cost(x2) }
  }
  const f = (a + b) / 2, c0 = cost(f)
  // how sharply does the cost rise? One sigma is where it has risen by the noise of one residual.
  const sigma = Math.max(0.3, Math.sqrt(marks.reduce((s, m) => s + m.sharp * m.sharp, 0) / marks.length))
  const dof = Math.max(1, marks.length * 2 - 1)
  const noise2 = Math.max(sigma * sigma, c0 / dof)
  const h = 0.02 * f
  const curve = (cost(f + h) + cost(f - h) - 2 * c0) / (h * h)       // second derivative
  if (!(curve > 0)) return null
  const sd = Math.sqrt(2 * noise2 / curve)
  const doubt = sd / f
  if (!(doubt < 0.12)) return null
  return { lens: centred(width, height, f), focalDoubt: Math.max(doubt, 0.01), from: 'marks' }
}
