// Printed marks: making them (SVG, true to size) and reading them (all marks of a picture, corners to a part of a pixel).
//
// A mark is a QR code inside a black square frame. The frame is found like any dark ring whose outline is a
// four-sided shape; its four outer edges are fitted as lines on the grey values, which gives the corners far more
// exactly than the QR code's own modules would. The corners also say where every module of the code lies: each is
// measured on its own spot and jsQR reads the clean redrawn code. Nothing here needs BarcodeDetector, a canvas or the DOM.
import jsqrModule from 'jsqr'
import qrcode from 'qrcode-generator'
import { ANCHOR_CODE, THING_CODE } from '../model'
import { applyH, homography, type P2 } from './math'

export type Picture = { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export interface Grey { width: number; height: number; data: Float32Array }

export interface CodeHit {
  text: string
  kind: 'anchor' | 'thing' | 'other'
  id: string
  /** Top-left, top-right, bottom-right, bottom-left of the black frame's outer edge, in pixels. */
  corners: [P2, P2, P2, P2]
  /** 1-sigma of a corner in pixels, from how well the edges fitted. */
  sharp: number
  /** True when the code was too small to read letter by letter and was recognised among the `known` texts. */
  matched?: boolean
}

/** Layout of a mark in QR modules: code, white ring, black frame. */
export const QUIET = 3
export const FRAME = 1.5
export const markModules = (n: number): number => n + 2 * (QUIET + FRAME)

type JsQR = (data: Uint8ClampedArray, width: number, height: number, opts?: { inversionAttempts?: string }) =>
  { data: string; location: { topLeftCorner: { x: number; y: number } } } | null
const jsQR: JsQR = (typeof jsqrModule === 'function' ? jsqrModule : (jsqrModule as unknown as { default: JsQR }).default) as JsQR

// ------------------------------------------------------------------ making

/** The modules of the QR code for a text: n and a function that says whether (row, column) is dark. */
export function codeModules(text: string): { n: number; dark: (r: number, c: number) => boolean } {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  return { n, dark: (r, c) => qr.isDark(r, c) }
}

/** Is the point (x, y) of a mark dark? x to the right, y down, both 0..1 across the black frame's outer edge. */
export function markInk(text: string): (x: number, y: number) => boolean {
  const { n, dark } = codeModules(text)
  const t = markModules(n)
  return (x, y) => {
    if (x < 0 || y < 0 || x > 1 || y > 1) return false
    const mx = x * t, my = y * t
    if (mx < FRAME || my < FRAME || mx > t - FRAME || my > t - FRAME) return true
    const c = Math.floor(mx - FRAME - QUIET), r = Math.floor(my - FRAME - QUIET)
    if (c < 0 || r < 0 || c >= n || r >= n) return false
    return dark(r, c)
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))

/**
 * SVG of a mark for printing. `sizeMetres` is the outer edge of the black frame: that is the number to store as
 * Anchor.size or Thing.labelSize. The SVG carries its size in mm; print it at 100 %.
 */
export function makeCode(kind: 'anchor' | 'thing', id: string, sizeMetres: number, name?: string):
  { svg: string; widthMm: number; heightMm: number; text: string } {
  if (!(sizeMetres > 0.005 && sizeMetres < 2)) throw new Error('makeCode: size must be in metres, between 5 mm and 2 m')
  if (!/^[A-Za-z0-9._~-]{1,40}$/.test(id)) throw new Error('makeCode: id must be 1 to 40 letters, digits, . _ ~ -')
  const text = (kind === 'anchor' ? ANCHOR_CODE : THING_CODE) + id
  const { n, dark } = codeModules(text)
  const size = sizeMetres * 1000
  const m = size / markModules(n)                         // one module in mm
  const margin = Math.max(3 * m, 3)                       // white around the frame: the edge fit needs it
  const font = Math.min(Math.max(size * 0.075, 2.4), 9)
  const label = name ?? id
  const textH = font * 2.9
  const W = size + 2 * margin, H = size + 2 * margin + textH
  const f = (v: number) => (Math.round(v * 1000) / 1000).toString()
  let d = ''
  const o = margin + (FRAME + QUIET) * m
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!dark(r, c)) { c++; continue }
      let e = c
      while (e + 1 < n && dark(r, e + 1)) e++
      d += `M${f(o + c * m)} ${f(o + r * m)}h${f((e - c + 1) * m)}v${f(m)}h${f(-(e - c + 1) * m)}z`
      c = e + 1
    }
  }
  const fr = FRAME * m
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(W)}mm" height="${f(H)}mm" viewBox="0 0 ${f(W)} ${f(H)}">` +
    `<rect width="${f(W)}" height="${f(H)}" fill="#fff"/>` +
    `<path fill="#000" fill-rule="evenodd" d="M${f(margin)} ${f(margin)}h${f(size)}v${f(size)}h${f(-size)}z` +
    `M${f(margin + fr)} ${f(margin + fr)}v${f(size - 2 * fr)}h${f(size - 2 * fr)}v${f(-(size - 2 * fr))}z"/>` +
    `<path fill="#000" shape-rendering="crispEdges" d="${d}"/>` +
    `<text x="${f(W / 2)}" y="${f(size + 2 * margin + font * 0.9)}" font-family="Arial, Helvetica, sans-serif" font-size="${f(font)}" font-weight="700" text-anchor="middle">${esc(label)}</text>` +
    `<text x="${f(W / 2)}" y="${f(size + 2 * margin + font * 2.1)}" font-family="Arial, Helvetica, sans-serif" font-size="${f(font * 0.62)}" text-anchor="middle" fill="#444">` +
    `${esc(kind === 'anchor' ? 'do not move' : 'label')} · black frame ${f(Math.round(size * 10) / 10)} mm · top ↑</text>` +
    `</svg>`
  return { svg, widthMm: W, heightMm: H, text }
}

// ------------------------------------------------------------------ reading

export function toGrey(p: Picture): Grey {
  const n = p.width * p.height, d = p.data, g = new Float32Array(n)
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * d[j]! + 0.587 * d[j + 1]! + 0.114 * d[j + 2]!
  return { width: p.width, height: p.height, data: g }
}
/** Shrinks by a whole factor, averaging. */
export function shrink(g: Grey, k: number): Grey {
  if (k <= 1) return g
  const w = Math.floor(g.width / k), h = Math.floor(g.height / k), o = new Float32Array(w * h), inv = 1 / (k * k)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0
    for (let j = 0; j < k; j++) { const row = (y * k + j) * g.width + x * k; for (let i = 0; i < k; i++) s += g.data[row + i]! }
    o[y * w + x] = s * inv
  }
  return { width: w, height: h, data: o }
}
/** Grey value at a point between pixels (pixel centres at +0.5). */
export function sample(g: Grey, u: number, v: number): number {
  let x = u - 0.5, y = v - 0.5
  if (x < 0) x = 0; else if (x > g.width - 1.001) x = g.width - 1.001
  if (y < 0) y = 0; else if (y > g.height - 1.001) y = g.height - 1.001
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * g.width + x0, d = g.data
  return (d[i]! * (1 - fx) + d[i + 1]! * fx) * (1 - fy) + (d[i + g.width]! * (1 - fx) + d[i + g.width + 1]! * fx) * fy
}

interface Candidate { quad: P2[]; area: number }

/** Dark rings with a four-sided outline, in the coordinates of the grey picture given. */
function findQuads(g: Grey): Candidate[] {
  const { width: w, height: h, data } = g
  // dark = clearly below the mean of its surroundings
  const W1 = w + 1
  const integral = new Float64Array(W1 * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) { row += data[y * w + x]!; integral[(y + 1) * W1 + x + 1] = integral[y * W1 + x + 1]! + row }
  }
  const rad = Math.max(8, Math.round(Math.min(w, h) / 20))
  const label = new Int32Array(w * h)
  const parent: number[] = [0]
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]! } return a }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - rad), y1 = Math.min(h, y + rad + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - rad), x1 = Math.min(w, x + rad + 1)
      const mean = (integral[y1 * W1 + x1]! - integral[y0 * W1 + x1]! - integral[y1 * W1 + x0]! + integral[y0 * W1 + x0]!) / ((x1 - x0) * (y1 - y0))
      const v = data[y * w + x]!
      if (!(v < mean * 0.8 - 3)) continue
      const i = y * w + x
      const left = x > 0 ? label[i - 1]! : 0
      const up = y > 0 ? label[i - w]! : 0
      const ul = x > 0 && y > 0 ? label[i - w - 1]! : 0
      const ur = x < w - 1 && y > 0 ? label[i - w + 1]! : 0
      let l = left || up || ul || ur
      if (!l) { l = parent.length; parent.push(l) }
      else {
        l = find(l)
        for (const o of [up, ul, ur]) { if (o) { const r = find(o); if (r !== l) { parent[r] = l } } }
      }
      label[i] = l
    }
  }
  // boxes and counts
  const nl = parent.length
  const root = new Int32Array(nl)
  for (let l = 1; l < nl; l++) root[l] = find(l)
  const count = new Int32Array(nl), minX = new Int32Array(nl).fill(w), maxX = new Int32Array(nl).fill(-1), minY = new Int32Array(nl).fill(h), maxY = new Int32Array(nl).fill(-1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l0 = label[y * w + x]!
    if (!l0) continue
    const l = root[l0]!
    label[y * w + x] = l
    count[l]!++
    if (x < minX[l]!) minX[l] = x
    if (x > maxX[l]!) maxX[l] = x
    if (y < minY[l]!) minY[l] = y
    if (y > maxY[l]!) maxY[l] = y
  }
  const out: Candidate[] = []
  for (let l = 1; l < nl; l++) {
    if (root[l] !== l) continue
    const bw = maxX[l]! - minX[l]! + 1, bh = maxY[l]! - minY[l]! + 1
    if (bw < 12 || bh < 12 || count[l]! < 40) continue
    if (minX[l]! <= 0 || minY[l]! <= 0 || maxX[l]! >= w - 1 || maxY[l]! >= h - 1) continue
    if (count[l]! > 0.55 * bw * bh) continue
    // outline points: first and last pixel of every row and column of the box
    const pts: P2[] = []
    for (let y = minY[l]!; y <= maxY[l]!; y++) {
      let a = -1, b = -1
      for (let x = minX[l]!; x <= maxX[l]!; x++) if (label[y * w + x] === l) { if (a < 0) a = x; b = x }
      if (a >= 0) { pts.push([a, y], [a, y + 1], [b + 1, y], [b + 1, y + 1]) }
    }
    for (let x = minX[l]!; x <= maxX[l]!; x++) {
      let a = -1, b = -1
      for (let y = minY[l]!; y <= maxY[l]!; y++) if (label[y * w + x] === l) { if (a < 0) a = y; b = y }
      if (a >= 0) { pts.push([x, a], [x + 1, a], [x, b + 1], [x + 1, b + 1]) }
    }
    const hull = convexHull(pts)
    if (hull.length < 4) continue
    const quad = fourCorners(hull)
    if (!quad) continue
    const qa = Math.abs(polyArea(quad)), ha = Math.abs(polyArea(hull))
    if (qa < 100 || qa / ha < 0.86) continue
    const ring = count[l]! / qa
    if (ring < 0.07 || ring > 0.5) continue
    // no very thin slivers
    let shortest = Infinity, longest = 0
    for (let i = 0; i < 4; i++) { const e = Math.hypot(quad[(i + 1) % 4]![0] - quad[i]![0], quad[(i + 1) % 4]![1] - quad[i]![1]); shortest = Math.min(shortest, e); longest = Math.max(longest, e) }
    if (shortest < 8 || shortest < longest * 0.12) continue
    out.push({ quad, area: qa })
  }
  out.sort((a, b) => b.area - a.area)
  return out.slice(0, 60)
}

function convexHull(pts: P2[]): P2[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cr = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo: P2[] = []
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop(); lo.push(q) }
  const up: P2[] = []
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]!; while (up.length >= 2 && cr(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop(); up.push(q) }
  lo.pop(); up.pop()
  return lo.concat(up)
}
const polyArea = (p: P2[]): number => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i]!, b = p[(i + 1) % p.length]!; s += a[0] * b[1] - a[1] * b[0] } return s / 2 }

/** The four hull points that span the largest four-sided shape (a good guess, then improved point by point). */
function fourCorners(hull: P2[]): P2[] | null {
  const n = hull.length
  let cx = 0, cy = 0
  for (const p of hull) { cx += p[0] / n; cy += p[1] / n }
  let i0 = 0, best = -1
  for (let i = 0; i < n; i++) { const d = (hull[i]![0] - cx) ** 2 + (hull[i]![1] - cy) ** 2; if (d > best) { best = d; i0 = i } }
  let i1 = 0; best = -1
  for (let i = 0; i < n; i++) { const d = (hull[i]![0] - hull[i0]![0]) ** 2 + (hull[i]![1] - hull[i0]![1]) ** 2; if (d > best) { best = d; i1 = i } }
  const a = hull[i0]!, b = hull[i1]!
  let i2 = -1, i3 = -1, hi = 1e-9, lo = -1e-9
  for (let i = 0; i < n; i++) {
    const s = (b[0] - a[0]) * (hull[i]![1] - a[1]) - (b[1] - a[1]) * (hull[i]![0] - a[0])
    if (s > hi) { hi = s; i2 = i }
    if (s < lo) { lo = s; i3 = i }
  }
  if (i2 < 0 || i3 < 0) return null
  let idx = [i0, i1, i2, i3].sort((x, y) => x - y)
  // hill climbing: move each corner along the hull while the area grows
  const area = (ix: number[]) => Math.abs(polyArea(ix.map(i => hull[i]!)))
  let cur = area(idx)
  for (let round = 0; round < 50; round++) {
    let moved = false
    for (let k = 0; k < 4; k++) for (const stepBy of [1, -1]) {
      const t = idx.slice()
      t[k] = (t[k]! + stepBy + n) % n
      if (new Set(t).size < 4) continue
      const ts = t.slice().sort((x, y) => x - y)
      const ar = area(ts)
      if (ar > cur + 1e-9) { cur = ar; idx = ts; moved = true }
    }
    if (!moved) break
  }
  return idx.map(i => hull[i]!)
}

interface Line { nx: number; ny: number; c: number; rms: number; count: number }   // nx*u + ny*v = c

/** How far inside the outer edge the middle of the frame's black band runs, as a part of the mark's size. */
const bandInset = (n: number): number => FRAME / 2 / markModules(n)

/** The outer corners of a mark from the four corners of the middle line of its black band. */
export function outerFromBand(band: P2[], n: number): P2[] | null {
  const d = bandInset(n)
  const hm = homography([[d, d], [1 - d, d], [1 - d, 1 - d], [d, 1 - d]], band)
  return hm ? ([[0, 0], [1, 0], [1, 1], [0, 1]] as P2[]).map(c => applyH(hm, c)) : null
}

/**
 * Measures the black frame on the grey values and returns the mark's outer corners.
 * What is fitted is the middle line of the black band, not its outer edge: when the band is only two or three
 * pixels wide, blur makes it look wider than it is and its edges move outward (measured: 0.5 px on a mark of 40 px,
 * which puts the camera 2.5 % too near), while its middle stays where it is. The outer corners follow from the
 * middle line and the known width of the band. `quad` goes round the frame's outer edge, in pixels of `g`;
 * `n`: modules of the code, if known. Null if the band cannot be seen.
 */
export function refineQuad(g: Grey, quad: P2[], rounds = 3, slack = 1, n = 21): { corners: P2[]; band: P2[]; sharp: number } | null {
  let q = quad.map(p => [p[0], p[1]] as P2)
  let band = q
  let sharp = 1
  const part = FRAME / markModules(n)                      // width of the band as a part of the mark's size
  for (let round = 0; round < rounds; round++) {
    const cx = (q[0]![0] + q[1]![0] + q[2]![0] + q[3]![0]) / 4, cy = (q[0]![1] + q[1]![1] + q[2]![1] + q[3]![1]) / 4
    const lines: Line[] = []
    for (let e = 0; e < 4; e++) {
      const a = q[e]!, b = q[(e + 1) % 4]!
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len < 6) return null
      const tx = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len
      let nx = ty, ny = -tx
      if ((a[0] + b[0]) / 2 * nx + (a[1] + b[1]) / 2 * ny < cx * nx + cy * ny) { nx = -nx; ny = -ny }   // points away from the middle
      // the band as it lies along this edge: its width is that of the mark across this edge, times `part`
      const o = q[(e + 2) % 4]!, o2 = q[(e + 3) % 4]!
      const across = Math.abs(((o[0] + o2[0]) / 2 - (a[0] + b[0]) / 2) * nx + ((o[1] + o2[1]) / 2 - (a[1] + b[1]) / 2) * ny)
      const T = Math.max(1, across * part)
      const extra = round === 0 ? slack + 0.5 : 0              // first round: the guess may be a pixel or two off
      // from the white ring inside the band (it is two bands wide) to the white paper outside
      const from = -(T + Math.max(1.5, Math.min(T * 0.9, 12))) - extra, to = Math.max(2.5, Math.min(T * 1.3, 14)) + extra
      const ds = 0.25
      const steps = Math.ceil((to - from) / ds) + 1
      const k = Math.max(6, Math.min(80, Math.round(len / 1.5)))
      const pu: number[] = [], pv: number[] = []
      const prof = new Float64Array(steps)
      for (let i = 0; i < k; i++) {
        const t = 0.1 + 0.8 * (i + 0.5) / k
        const bu = a[0] + (b[0] - a[0]) * t, bv = a[1] + (b[1] - a[1]) * t
        let lo = Infinity, hi = -Infinity
        for (let s = 0; s < steps; s++) {
          const d = from + s * ds
          const val = sample(g, bu + nx * d, bv + ny * d)
          prof[s] = val
          if (val < lo) lo = val
          if (val > hi) hi = val
        }
        if (hi - lo < 12) continue
        // going outward: where the profile climbs out of the band through the middle value (nearest to the guess),
        // and before that, where it fell into the band
        const mid = (lo + hi) / 2
        let rise = NaN, riseAt = -1, bestAbs = Infinity
        for (let s = 0; s + 1 < steps; s++) {
          const p0 = prof[s]!, p1 = prof[s + 1]!
          if (p0 <= mid && p1 > mid) {
            const d = from + (s + (mid - p0) / (p1 - p0)) * ds
            if (Math.abs(d) < bestAbs) { bestAbs = Math.abs(d); rise = d; riseAt = s }
          }
        }
        if (riseAt < 0) continue
        let fall = NaN
        for (let s = riseAt - 1; s >= 0; s--) {
          const p0 = prof[s]!, p1 = prof[s + 1]!
          if (p0 > mid && p1 <= mid) { fall = from + (s + (p0 - mid) / (p0 - p1)) * ds; break }
        }
        // the middle of the band; if its inner side is out of sight, half a band inside its outer side
        const centre = Number.isNaN(fall) || rise - fall > 2.2 * T + 1.5 ? rise - T / 2 : (rise + fall) / 2
        pu.push(bu + nx * centre); pv.push(bv + ny * centre)
      }
      const line = fitLine(pu, pv)
      if (!line) return null
      lines.push(line)
    }
    const next: P2[] = []
    for (let e = 0; e < 4; e++) {
      const l1 = lines[(e + 3) % 4]!, l2 = lines[e]!          // corner e is where edge e-1 meets edge e
      const det = l1.nx * l2.ny - l1.ny * l2.nx
      if (Math.abs(det) < 1e-6) return null
      next.push([(l1.c * l2.ny - l1.ny * l2.c) / det, (l1.nx * l2.c - l1.c * l2.nx) / det])
    }
    band = next
    const outer = outerFromBand(band, n)
    if (!outer) return null
    q = outer
    let s2 = 0
    for (const l of lines) s2 += (l.rms * l.rms) * 4 / Math.max(l.count, 1)
    sharp = Math.sqrt(0.08 * 0.08 + s2 / 2)                  // two lines meet in a corner; each is 4/k uncertain at its end
  }
  return { corners: q, band, sharp }
}

function fitLine(pu: number[], pv: number[]): Line | null {
  let keep = pu.map((_, i) => i)
  if (keep.length < 4) return null
  let line: Line | null = null
  for (let pass = 0; pass < 3; pass++) {
    const n = keep.length
    let mu = 0, mv = 0
    for (const i of keep) { mu += pu[i]! / n; mv += pv[i]! / n }
    let suu = 0, svv = 0, suv = 0
    for (const i of keep) { const du = pu[i]! - mu, dv = pv[i]! - mv; suu += du * du; svv += dv * dv; suv += du * dv }
    const th = 0.5 * Math.atan2(2 * suv, suu - svv)        // direction of the line
    const nx = -Math.sin(th), ny = Math.cos(th)
    const c = nx * mu + ny * mv
    let ss = 0
    const res = keep.map(i => { const r = nx * pu[i]! + ny * pv[i]! - c; ss += r * r; return r })
    const rms = Math.sqrt(ss / n)
    line = { nx, ny, c, rms, count: n }
    const limit = Math.max(2.5 * rms, 0.35)
    const kept = keep.filter((_, j) => Math.abs(res[j]!) <= limit)
    if (kept.length === keep.length || kept.length < Math.max(4, pu.length * 0.5)) break
    keep = kept
  }
  return line
}

const PATCH = 232
const INNER = 0.056        // cuts the frame away for every code size used, and leaves most of the white ring

/** Code sizes in modules that are tried: QR versions 1 to 4, enough for an id of 40 letters. */
const SIZES = [21, 25, 29, 33]
const FINDER = (i: number, j: number): boolean => i === 0 || j === 0 || i === 6 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4)

/**
 * Reads the code from the places where its modules must be. The frame's corners say exactly where every module
 * lies, so each one is measured on its own spot and the code is drawn again, clean and large, for jsQR. This still
 * reads codes whose modules are less than two pixels wide, where a reader that has to find the code first gives up.
 */
function decodeGrid(g: Grey, hm: number[], known: Known[]): { text: string; turn: number; matched?: boolean } | null {
  const tries: { n: number; bits: Uint8Array; score: number }[] = []
  const seenVals = new Map<number, Float32Array>()
  for (const n of SIZES) {
    const t = markModules(n)
    // how dark is ink, how light is paper? From the frame and the white ring, all the way round.
    let black = 0, white = 0
    const K = 14
    for (let i = 0; i < K; i++) {
      const s = 0.12 + 0.76 * (i + 0.5) / K, fb = 0.75 / t, fw = (FRAME + 1.5) / t
      for (const [x, y, dx, dy] of [[s, 0, 0, 1], [s, 1, 0, -1], [0, s, 1, 0], [1, s, -1, 0]] as const) {
        const pb = applyH(hm, [x + dx * fb, y + dy * fb]), pw = applyH(hm, [x + dx * fw, y + dy * fw])
        black += sample(g, pb[0], pb[1]); white += sample(g, pw[0], pw[1])
      }
    }
    black /= 4 * K; white /= 4 * K
    if (white - black < 14) return null
    const thr = (black + white) / 2
    const bits = new Uint8Array(n * n), vals = new Float32Array(n * n)
    const o = 0.22 / t
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const x = (FRAME + QUIET + c + 0.5) / t, y = (FRAME + QUIET + r + 0.5) / t
      let v = 0
      for (const [ox, oy] of [[0, 0], [o, o], [-o, o], [o, -o], [-o, -o]] as const) { const q = applyH(hm, [x + ox, y + oy]); v += sample(g, q[0], q[1]) }
      vals[r * n + c] = v / 5
    }
    seenVals.set(n, vals)
    // A small module between light ones is washed out by blur: judge each one half against the whole mark and half
    // against its own surroundings (5 by 5 modules; outside the code the paper is white).
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      let m = 0
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const rr = r + j, cc = c + i; m += rr < 0 || cc < 0 || rr >= n || cc >= n ? white : vals[rr * n + cc]! }
      bits[r * n + c] = vals[r * n + c]! < 0.5 * thr + 0.5 * (m / 25) ? 1 : 0
    }
    // three of the four corners must hold the large squares of a QR code
    const corner = (r0: number, c0: number) => { let m = 0; for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) if ((bits[(r0 + i) * n + c0 + j] === 1) === FINDER(i, j)) m++; return m }
    const four = [corner(0, 0), corner(0, n - 7), corner(n - 7, n - 7), corner(n - 7, 0)].sort((a, b) => b - a)
    tries.push({ n, bits, score: four[0]! + four[1]! + four[2]! })
  }
  tries.sort((a, b) => b.score - a.score)
  for (const tr of tries.slice(0, 2)) {
    if (tr.score < 3 * 40) break
    const S = 6, Q = 4, side = (tr.n + 2 * Q) * S
    const rgba = new Uint8ClampedArray(side * side * 4).fill(255)
    for (let r = 0; r < tr.n; r++) for (let c = 0; c < tr.n; c++) {
      if (!tr.bits[r * tr.n + c]) continue
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const k = (((r + Q) * S + j) * side + (c + Q) * S + i) * 4; rgba[k] = rgba[k + 1] = rgba[k + 2] = 0 }
    }
    const read = jsQR(rgba, side, side, { inversionAttempts: 'dontInvert' })
    if (!read || !read.data) continue
    const tl = read.location.topLeftCorner
    const right = tl.x > side / 2, down = tl.y > side / 2
    return { text: read.data, turn: !right && !down ? 0 : right && !down ? 1 : right && down ? 2 : 3 }
  }
  return matchKnown(seenVals, known)
}

interface Known { text: string; n: number; /** +1 dark, -1 light, 0 for the parts every code of this size shares. */ ink: Int8Array }
function knownCode(text: string): Known {
  const { n, dark } = codeModules(text)
  const ink = new Int8Array(n * n)
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const shared = (r < 9 && c < 9) || (r < 9 && c >= n - 8) || (r >= n - 8 && c < 9) || r === 6 || c === 6 || (n > 21 && Math.abs(r - (n - 7)) <= 2 && Math.abs(c - (n - 7)) <= 2)
    ink[r * n + c] = shared ? 0 : dark(r, c) ? 1 : -1
  }
  return { text, n, ink }
}
/** How alike are the measured modules and a code, over the modules where `use` is not 0? -1..1. */
function alike(vals: Float32Array, n: number, turn: number, k: Known, only?: Int8Array): number {
  let sx = 0, sp = 0, sxx = 0, spp = 0, sxp = 0, m = 0
  for (let pr = 0; pr < n; pr++) for (let pc = 0; pc < n; pc++) {
    // where this spot of the frame lies in the code when the code's top-left is at corner `turn` of the frame
    const cr = turn === 0 ? pr : turn === 1 ? n - 1 - pc : turn === 2 ? n - 1 - pr : pc
    const cc = turn === 0 ? pc : turn === 1 ? pr : turn === 2 ? n - 1 - pc : n - 1 - pr
    const p = k.ink[cr * n + cc]!
    if (p === 0 || (only && only[cr * n + cc] === 0)) continue
    const x = -vals[pr * n + pc]!                       // dark ink is a low grey value
    sx += x; sp += p; sxx += x * x; spp += p * p; sxp += x * p; m++
  }
  if (m < 12) return 0
  const cov = sxp - sx * sp / m, vx = sxx - sx * sx / m, vp = spp - sp * sp / m
  return vx > 1e-9 && vp > 1e-9 ? cov / Math.sqrt(vx * vp) : 0
}
/**
 * Which of the known codes is this? Comparing all modules at once with a short list of codes still works when
 * single modules can no longer be told apart. It must be clearly one of them and clearly not the runner-up.
 */
function matchKnown(vals: Map<number, Float32Array>, known: Known[]): { text: string; turn: number; matched: boolean } | null {
  let best: { k: Known; turn: number; score: number } | null = null, second: { k: Known; turn: number; score: number } | null = null
  for (const k of known) {
    const v = vals.get(k.n)
    if (!v) continue
    let mine: { k: Known; turn: number; score: number } | null = null
    for (let turn = 0; turn < 4; turn++) { const score = alike(v, k.n, turn, k); if (!mine || score > mine.score) mine = { k, turn, score } }
    if (!mine) continue
    if (!best || mine.score > best.score) { second = best; best = mine } else if (!second || mine.score > second.score) second = mine
  }
  if (!best || best.score < 0.5) return null
  if (second) {
    if (best.score - second.score < 0.12) return null
    if (second.k.n === best.k.n) {
      // look only at the modules in which the two differ: there it must be the first, plainly
      const differ = new Int8Array(best.k.ink.length)
      let count = 0
      if (second.turn === best.turn) for (let i = 0; i < differ.length; i++) if (best.k.ink[i] !== 0 && best.k.ink[i] !== second.k.ink[i]) { differ[i] = 1; count++ }
      if (count >= 12 && alike(vals.get(best.k.n)!, best.k.n, best.turn, best.k, differ) < 0.4) return null
    }
  }
  return { text: best.k.text, turn: best.turn, matched: true }
}

/** Reads the code inside a refined quad. Returns the text and by how many corners the quad must be turned. */
function decode(g: Grey, corners: P2[], known: Known[]): { text: string; turn: number; matched?: boolean } | null {
  const hm = homography([[0, 0], [1, 0], [1, 1], [0, 1]], corners)
  if (!hm) return null
  const byGrid = decodeGrid(g, hm, known)
  if (byGrid) return byGrid
  const vals = new Float32Array(PATCH * PATCH)
  let lo = Infinity, hi = -Infinity
  for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) {
    const p = applyH(hm, [INNER + (1 - 2 * INNER) * (i + 0.5) / PATCH, INNER + (1 - 2 * INNER) * (j + 0.5) / PATCH])
    const v = sample(g, p[0], p[1])
    vals[j * PATCH + i] = v
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (hi - lo < 16) return null
  const rgba = new Uint8ClampedArray(PATCH * PATCH * 4)
  const tryRead = (binary: boolean) => {
    const mid = (lo + hi) / 2
    for (let i = 0; i < PATCH * PATCH; i++) {
      const v = binary ? (vals[i]! > mid ? 255 : 0) : (vals[i]! - lo) * 255 / (hi - lo)
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255
    }
    return jsQR(rgba, PATCH, PATCH, { inversionAttempts: 'dontInvert' })
  }
  const r = tryRead(false) ?? tryRead(true)
  if (!r || !r.data) return null
  const tl = r.location.topLeftCorner
  const right = tl.x > PATCH / 2, down = tl.y > PATCH / 2
  const turn = !right && !down ? 0 : right && !down ? 1 : right && down ? 2 : 3
  return { text: r.data, turn }
}

/**
 * All marks of a picture. Works on pictures of any size; for speed and memory the search runs on a copy of at most
 * `maxSide` pixels (default 2200) while the corners are measured on the full picture.
 * `known`: the texts of the marks of this house ('LS1A:hall', 'LS1T:keys'). A mark too small or too blurred to be
 * read letter by letter is then still recognised as one of them (`matched`), from about twice as far.
 * `trace` is told why a four-sided dark frame was not accepted as a mark.
 */
export function readCodes(picture: Picture | Grey, opts: { maxSide?: number; known?: string[]; trace?: (line: string) => void } = {}): CodeHit[] {
  const full: Grey = picture.data instanceof Float32Array ? picture as Grey : toGrey(picture as Picture)
  const k = Math.max(1, Math.ceil(Math.max(full.width, full.height) / (opts.maxSide ?? 2200)))
  const small = shrink(full, k)
  const hits: CodeHit[] = []
  const say = opts.trace
  const known: Known[] = []
  for (const t of new Set(opts.known ?? [])) { try { known.push(knownCode(t)) } catch { /* a text no code can hold */ } }
  for (const cand of findQuads(small)) {
    let quad = cand.quad.map(p => [p[0] * k, p[1] * k] as P2)
    if (polyArea(quad) < 0) quad = quad.reverse()             // clockwise on the screen
    const where = say ? `frame at ${quad.map(p => p.map(v => v.toFixed(0)).join(',')).join(' ')}` : ''
    const fine = refineQuad(full, quad, 3, k)
    if (!fine) { say?.(`${where}: its edges cannot be measured`); continue }
    const a = Math.abs(polyArea(fine.corners))
    if (a < 0.5 * cand.area * k * k || a > 2 * cand.area * k * k) { say?.(`${where}: the edges ran away`); continue }
    const read = decode(full, fine.corners, known)
    if (!read) { say?.(`${where}: no code can be read inside`); continue }
    // now the size of the code is known, and with it the exact width of the band
    let n = 21
    try { n = codeModules(read.text).n } catch { /* a foreign code too long for ours: keep the guess */ }
    const c = outerFromBand(fine.band, n) ?? fine.corners
    const corners: [P2, P2, P2, P2] = [c[read.turn % 4]!, c[(read.turn + 1) % 4]!, c[(read.turn + 2) % 4]!, c[(read.turn + 3) % 4]!]
    const kind = read.text.startsWith(ANCHOR_CODE) ? 'anchor' : read.text.startsWith(THING_CODE) ? 'thing' : 'other'
    const id = kind === 'other' ? read.text : read.text.slice(kind === 'anchor' ? ANCHOR_CODE.length : THING_CODE.length)
    if (hits.some(h => h.text === read.text && Math.hypot(h.corners[0][0] - corners[0][0], h.corners[0][1] - corners[0][1]) < 3)) continue
    const hit: CodeHit = { text: read.text, kind, id, corners, sharp: fine.sharp }
    if (read.matched) hit.matched = true
    hits.push(hit)
  }
  return hits
}
