// Where was this picture taken, when it shows no mark? By comparing it with the pictures of the scan.
// Corners with a small binary description (in the manner of ORB) are matched against points whose place in the house
// is known from two or more keyframes; the camera pose must then explain many of them at once. If it does not,
// the answer is "I do not know".
import type { Lens, Pose, Vec3 } from '../model'
import { shrink, toGrey, type Grey, type Picture } from './codes'
import { add, apply, dist, dot, fit, invert, inverse, nudge, project, qrot, ray, rng, scale, sub, unit, type P2 } from './math'
import { asLens, focalDoubtOf, radius90, withFocal, type SureLens } from './pose'

const WORK = 640                 // longest side of the picture the matching works on
const WORDS = 8                  // 256 bits per description

export interface Features { count: number; /** Pixels of the working picture. */ x: Float32Array; y: Float32Array; desc: Uint32Array }

// ------------------------------------------------------------------ corners and their descriptions

const CIRCLE: [number, number][] = [[0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3], [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3]]
const ANGLES = 30
const PAIRS: Int8Array[] = (() => {
  const r = rng(20261230)
  const base: number[] = []
  const pick = () => { for (;;) { const v = r.gauss() * 5.5; if (Math.abs(v) <= 12) return v } }
  for (let i = 0; i < 256; i++) base.push(pick(), pick(), pick(), pick())
  const out: Int8Array[] = []
  for (let a = 0; a < ANGLES; a++) {
    const c = Math.cos(a * 2 * Math.PI / ANGLES), s = Math.sin(a * 2 * Math.PI / ANGLES)
    const t = new Int8Array(256 * 4)
    for (let i = 0; i < 256 * 2; i++) { const x = base[i * 2]!, y = base[i * 2 + 1]!; t[i * 2] = Math.round(c * x - s * y); t[i * 2 + 1] = Math.round(s * x + c * y) }
    out.push(t)
  }
  return out
})()

function blurGrey(g: Grey, sigma: number): Grey {
  const rad = Math.max(1, Math.ceil(sigma * 2.5)), k = new Float32Array(2 * rad + 1)
  let sum = 0
  for (let i = -rad; i <= rad; i++) { k[i + rad] = Math.exp(-i * i / (2 * sigma * sigma)); sum += k[i + rad]! }
  for (let i = 0; i < k.length; i++) k[i]! /= sum
  const { width: w, height: h } = g, tmp = new Float32Array(w * h), out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -rad; i <= rad; i++) s += g.data[y * w + Math.min(w - 1, Math.max(0, x + i))]! * k[i + rad]!; tmp[y * w + x] = s }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -rad; i <= rad; i++) s += tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x]! * k[i + rad]!; out[y * w + x] = s }
  return { width: w, height: h, data: out }
}
function resample(g: Grey, factor: number): Grey {
  const w = Math.floor(g.width / factor), h = Math.floor(g.height / factor), out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(g.width - 1.001, (x + 0.5) * factor - 0.5), sy = Math.min(g.height - 1.001, (y + 0.5) * factor - 0.5)
    const x0 = Math.max(0, Math.floor(sx)), y0 = Math.max(0, Math.floor(sy)), fx = Math.max(0, sx - x0), fy = Math.max(0, sy - y0), i = y0 * g.width + x0
    out[y * w + x] = (g.data[i]! * (1 - fx) + g.data[i + 1]! * fx) * (1 - fy) + (g.data[i + g.width]! * (1 - fx) + g.data[i + g.width + 1]! * fx) * fy
  }
  return { width: w, height: h, data: out }
}

/** Corners of a grey picture (already at working size) with their descriptions. */
export function features(base: Grey, max = 900): Features {
  const xs: number[] = [], ys: number[] = [], descs: number[] = []
  let level = blurGrey(base, 0.7), factor = 1
  const perLevel = [0.5, 0.3, 0.2]
  for (let L = 0; L < 3; L++) {
    if (L > 0) { level = resample(blurGrey(level, 0.9), 1.5); factor *= 1.5 }
    const { width: w, height: h, data } = level
    const M = 19
    if (w < 2 * M + 8 || h < 2 * M + 8) break
    const smooth = blurGrey(level, 2)
    const off = CIRCLE.map(([dx, dy]) => dy * w + dx)
    const T = 9
    const score = new Float32Array(w * h)
    for (let y = M; y < h - M; y++) for (let x = M; x < w - M; x++) {
      const i = y * w + x, p = data[i]!
      // quick reject on the four compass points
      const a = data[i + off[0]!]!, b = data[i + off[8]!]!, c = data[i + off[4]!]!, d = data[i + off[12]!]!
      const hi = (a > p + T ? 1 : 0) + (b > p + T ? 1 : 0) + (c > p + T ? 1 : 0) + (d > p + T ? 1 : 0)
      const lo = (a < p - T ? 1 : 0) + (b < p - T ? 1 : 0) + (c < p - T ? 1 : 0) + (d < p - T ? 1 : 0)
      if (hi < 2 && lo < 2) continue
      let runB = 0, runD = 0, bestB = 0, bestD = 0, sum = 0
      for (let k = 0; k < 25; k++) {
        const v = data[i + off[k & 15]!]!
        if (v > p + T) { runB++; runD = 0; if (runB > bestB) bestB = runB } else if (v < p - T) { runD++; runB = 0; if (runD > bestD) bestD = runD } else { runB = 0; runD = 0 }
        if (k < 16) sum += Math.abs(v - p)
      }
      if (bestB >= 9 || bestD >= 9) score[i] = sum
    }
    // strongest of each neighbourhood, then the strongest of each cell of the picture, so that they spread out
    const cell = 24, cw = Math.ceil(w / cell), ch = Math.ceil(h / cell)
    const cells: { s: number; x: number; y: number }[][] = Array.from({ length: cw * ch }, () => [])
    for (let y = M; y < h - M; y++) for (let x = M; x < w - M; x++) {
      const i = y * w + x, s = score[i]!
      if (s === 0) continue
      if (s < score[i - 1]! || s < score[i + 1]! || s < score[i - w]! || s < score[i + w]! || s < score[i - w - 1]! || s < score[i - w + 1]! || s < score[i + w - 1]! || s <= score[i + w + 1]!) continue
      cells[Math.floor(y / cell) * cw + Math.floor(x / cell)]!.push({ s, x, y })
    }
    const want = Math.round(max * perLevel[L]!), each = Math.max(2, Math.ceil(want / (cw * ch) * 1.6))
    const picked: { s: number; x: number; y: number }[] = []
    for (const c of cells) { c.sort((p, q) => q.s - p.s); picked.push(...c.slice(0, each)) }
    picked.sort((p, q) => q.s - p.s)
    for (const k of picked.slice(0, want)) {
      // direction: from the middle to the centre of brightness
      let m10 = 0, m01 = 0
      for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) { if (dx * dx + dy * dy > 49) continue; const v = data[(k.y + dy) * w + k.x + dx]!; m10 += dx * v; m01 += dy * v }
      let ang = Math.atan2(m01, m10)
      if (ang < 0) ang += 2 * Math.PI
      const tbl = PAIRS[Math.round(ang / (2 * Math.PI) * ANGLES) % ANGLES]!
      const i0 = k.y * w + k.x
      for (let wd = 0; wd < WORDS; wd++) {
        let bits = 0
        for (let bit = 0; bit < 32; bit++) {
          const q = (wd * 32 + bit) * 4
          if (smooth.data[i0 + tbl[q + 1]! * w + tbl[q]!]! < smooth.data[i0 + tbl[q + 3]! * w + tbl[q + 2]!]!) bits |= (1 << bit)
        }
        descs.push(bits >>> 0)
      }
      xs.push((k.x + 0.5) * factor); ys.push((k.y + 0.5) * factor)
    }
  }
  return { count: xs.length, x: Float32Array.from(xs), y: Float32Array.from(ys), desc: Uint32Array.from(descs) }
}

function bitsSet(v: number): number {
  v = v - ((v >>> 1) & 0x55555555)
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}
function hamming(a: Uint32Array, ai: number, b: Uint32Array, bi: number): number {
  let d = 0
  for (let k = 0; k < WORDS; k++) d += bitsSet(a[ai + k]! ^ b[bi + k]!)
  return d
}

/** The picture at working size, and the lens that goes with it. */
function prepare(picture: Picture | Grey, lens: Lens): { grey: Grey; lens: Lens } {
  const full: Grey = picture.data instanceof Float32Array ? picture as Grey : toGrey(picture as Picture)
  const k = Math.max(1, Math.ceil(Math.max(full.width, full.height) / WORK))
  const grey = shrink(full, k)
  const kx = grey.width / lens.width, ky = grey.height / lens.height
  return { grey, lens: { width: grey.width, height: grey.height, fx: lens.fx * kx, fy: lens.fy * ky, cx: lens.cx * kx, cy: lens.cy * ky } }
}

// ------------------------------------------------------------------ the index of a scan

export interface MatchIndex {
  /** x, y, z of every point, house frame. */
  points: Float32Array
  /** Descriptions, 8 numbers each; several may belong to one point. */
  desc: Uint32Array
  /** Point of every description. */
  owner: Int32Array
  /** Keyframe (index into `frames`) that every description was seen in. */
  seenIn: Int32Array
  frames: { id: string; pose: Pose }[]
}

interface Frame { id: string; pose: Pose; lens: Lens; f: Features; point: Int32Array }

function closest(c1: Vec3, d1: Vec3, c2: Vec3, d2: Vec3): { p: Vec3; s: number; t: number; gap: number } | null {
  const w = sub(c1, c2), a = dot(d1, d1), b = dot(d1, d2), c = dot(d2, d2), d = dot(d1, w), e = dot(d2, w)
  const den = a * c - b * b
  if (den < 1e-10) return null
  const s = (b * e - c * d) / den, t = (a * e - b * d) / den
  const p1 = add(c1, scale(d1, s)), p2 = add(c2, scale(d2, t))
  return { p: scale(add(p1, p2), 0.5), s, t, gap: dist(p1, p2) }
}

/**
 * Prepares the pictures of a scan for matching: finds points that two or more keyframes see and works out where they
 * are. Slow (seconds per keyframe); do it once per scan, in a worker, and keep the result (it is plain arrays).
 * The keyframes need poses (from the anchors) and must overlap: neighbours a step apart, looking at the same things.
 */
export function buildMatchIndex(keyframes: { id: string; picture: Picture | Grey; lens: Lens | SureLens; pose: Pose }[]): MatchIndex {
  const frames: Frame[] = keyframes.map(k => {
    const p = prepare(k.picture, asLens(k.lens))
    const f = features(p.grey)
    return { id: k.id, pose: k.pose, lens: p.lens, f, point: new Int32Array(f.count).fill(-1) }
  })
  const pts: number[] = [], desc: number[] = [], owner: number[] = [], seenIn: number[] = []
  const pushDesc = (fr: Frame, fi: number, i: number, pid: number) => {
    for (let k = 0; k < WORDS; k++) desc.push(fr.f.desc[i * WORDS + k]!)
    owner.push(pid); seenIn.push(fi); fr.point[i] = pid
  }
  for (let a = 0; a < frames.length; a++) for (let b = a + 1; b < frames.length; b++) {
    const A = frames[a]!, B = frames[b]!
    const base = dist(A.pose.pos, B.pose.pos)
    if (base < 0.04 || base > 3.5) continue
    if (dot(qrot(A.pose.rot, [0, 0, -1]), qrot(B.pose.rot, [0, 0, -1])) < 0.4) continue
    // nearest in both directions, and clearly better than the second
    const bestOfA = new Int32Array(A.f.count).fill(-1), bestOfB = new Int32Array(B.f.count).fill(-1), distB = new Int32Array(B.f.count).fill(999)
    for (let i = 0; i < A.f.count; i++) {
      let d1 = 999, d2 = 999, j1 = -1
      for (let j = 0; j < B.f.count; j++) {
        const d = hamming(A.f.desc, i * WORDS, B.f.desc, j * WORDS)
        if (d < d1) { d2 = d1; d1 = d; j1 = j } else if (d < d2) d2 = d
        if (d < distB[j]!) { distB[j] = d; bestOfB[j] = i }
      }
      if (d1 <= 60 && d1 < 0.85 * d2) bestOfA[i] = j1
    }
    const invA = invert(A.pose), invB = invert(B.pose)
    for (let i = 0; i < A.f.count; i++) {
      const j = bestOfA[i]!
      if (j < 0 || bestOfB[j] !== i) continue
      const dA = unit(qrot(A.pose.rot, ray(A.lens, [A.f.x[i]!, A.f.y[i]!]))), dB = unit(qrot(B.pose.rot, ray(B.lens, [B.f.x[j]!, B.f.y[j]!])))
      if (dot(dA, dB) > Math.cos(1.5 * Math.PI / 180)) continue                 // rays nearly parallel: depth unknown
      const m = closest(A.pose.pos, dA, B.pose.pos, dB)
      if (!m || m.s < 0.15 || m.t < 0.15 || m.s > 25 || m.t > 25) continue
      const ua = project(A.lens, apply(invA, m.p)), ub = project(B.lens, apply(invB, m.p))
      if (!ua || !ub) continue
      if (Math.hypot(ua[0] - A.f.x[i]!, ua[1] - A.f.y[i]!) > 2.2 || Math.hypot(ub[0] - B.f.x[j]!, ub[1] - B.f.y[j]!) > 2.2) continue
      const pa = A.point[i]!, pb = B.point[j]!
      if (pa >= 0 && pb < 0) {
        if (dist([pts[pa * 3]!, pts[pa * 3 + 1]!, pts[pa * 3 + 2]!], m.p) < 0.05 + 0.03 * m.s) pushDesc(B, b, j, pa)
      } else if (pb >= 0 && pa < 0) {
        if (dist([pts[pb * 3]!, pts[pb * 3 + 1]!, pts[pb * 3 + 2]!], m.p) < 0.05 + 0.03 * m.s) pushDesc(A, a, i, pb)
      } else if (pa < 0 && pb < 0) {
        const pid = pts.length / 3
        pts.push(m.p[0], m.p[1], m.p[2])
        pushDesc(A, a, i, pid); pushDesc(B, b, j, pid)
      }
    }
  }
  return { points: Float32Array.from(pts), desc: Uint32Array.from(desc), owner: Int32Array.from(owner), seenIn: Int32Array.from(seenIn), frames: frames.map(f => ({ id: f.id, pose: f.pose })) }
}

// ------------------------------------------------------------------ asking

export type MatchAnswer =
  | {
    known: true
    /** Camera to house. */
    pose: Pose
    /** Radius in metres that holds the camera's true place 9 times out of 10. */
    doubt: number
    turnDoubt: number
    /** How many points of the scan the pose explains. */
    inliers: number
    /** Keyframes that most of those points come from, best first. */
    keyframes: string[]
    /** For `placeThing`, as in the answer of `poseFromMarks`. */
    cov: number[]
    about: Vec3
    anchorVar: number
  }
  | { known: false; why: 'too-few-features' | 'no-agreement' | 'weak-geometry' }

const INLIER_PX = 3
const MIN_INLIERS = 14

/**
 * The camera pose of a picture without marks, or `known: false`. It only answers when at least 14 points of the scan
 * agree on one pose, they are spread over the picture, and the place comes out to better than `maxDoubt` metres.
 */
export function matchPicture(photo: { picture: Picture | Grey; lens: Lens | SureLens }, index: MatchIndex, opts: { maxDoubt?: number; seed?: number } = {}): MatchAnswer {
  const prep = prepare(photo.picture, asLens(photo.lens))
  const lens = prep.lens
  const f = features(prep.grey)
  const nd = index.owner.length
  if (f.count < 40 || nd < 30) return { known: false, why: 'too-few-features' }
  // best scan point for every corner of the picture; the second best must be another point and clearly worse
  const cand = new Map<number, { i: number; d: number; frame: number }>()
  for (let i = 0; i < f.count; i++) {
    let d1 = 999, d2 = 999, o1 = -1, k1 = -1
    for (let k = 0; k < nd; k++) {
      const d = hamming(f.desc, i * WORDS, index.desc, k * WORDS)
      if (d < d1) { if (index.owner[k] !== o1) d2 = d1; d1 = d; o1 = index.owner[k]!; k1 = k }
      else if (d < d2 && index.owner[k] !== o1) d2 = d
    }
    if (d1 > 64 || d1 >= 0.82 * d2) continue
    const old = cand.get(o1)
    if (!old || d1 < old.d) cand.set(o1, { i, d: d1, frame: index.seenIn[k1]! })
  }
  const pairs = [...cand.entries()].map(([pid, c]) => ({
    X: [index.points[pid * 3]!, index.points[pid * 3 + 1]!, index.points[pid * 3 + 2]!] as Vec3,
    uv: [f.x[c.i]!, f.y[c.i]!] as P2, frame: c.frame,
  }))
  if (pairs.length < MIN_INLIERS) return { known: false, why: 'no-agreement' }

  const err = (p: Pose, q: { X: Vec3; uv: P2 }): number => {
    const uv = project(lens, apply(invert(p), q.X))
    return uv ? Math.hypot(uv[0] - q.uv[0], uv[1] - q.uv[1]) : 1e6
  }
  const refine = (start: Pose, set: typeof pairs, ln: Lens = lens, iterations = 12) => fit(start, 6, (p, d) => nudge(p, d), p => {
    const inv = invert(p), o: number[] = []
    for (const q of set) { const uv = project(ln, apply(inv, q.X)); if (uv) o.push(uv[0] - q.uv[0], uv[1] - q.uv[1]); else o.push(300, 300) }
    return o
  }, { iterations, huber: 4 })
  const count = (p: Pose) => { let n = 0; for (const q of pairs) if (err(p, q) < INLIER_PX) n++; return n }

  const r = rng(opts.seed ?? 7)
  let best: Pose | null = null, bestN = 0
  const rounds = 220
  for (let it = 0; it < rounds; it++) {
    const pick = new Set<number>()
    while (pick.size < 4) pick.add(r.int(pairs.length))
    const four = [...pick].map(i => pairs[i]!)
    // start from the keyframe that saw the first of the four: the camera is probably not far from it
    const got = refine(index.frames[four[0]!.frame]!.pose, four, lens, 8)
    if (got.cost > 4 * 8) continue
    const n = count(got.state)
    if (n > bestN) { bestN = n; best = got.state }
    if (bestN > 0.6 * pairs.length && bestN >= 40) break
  }
  if (!best || bestN < MIN_INLIERS) return { known: false, why: 'no-agreement' }
  let pose = best, inl = pairs.filter(q => err(pose, q) < INLIER_PX)
  let last = refine(pose, inl)
  for (let k = 0; k < 3; k++) {
    last = refine(pose, inl)
    pose = last.state
    inl = pairs.filter(q => err(pose, q) < INLIER_PX)
    if (inl.length < MIN_INLIERS) return { known: false, why: 'no-agreement' }
  }
  last = refine(pose, inl); pose = last.state
  // the points must be spread over the picture and through the room, or the pose is only half held
  let mx = 0, my = 0
  for (const q of inl) { mx += q.uv[0] / inl.length; my += q.uv[1] / inl.length }
  let sp = 0
  for (const q of inl) sp += ((q.uv[0] - mx) ** 2 + (q.uv[1] - my) ** 2) / inl.length
  if (Math.sqrt(sp) < 0.1 * Math.hypot(lens.width, lens.height)) return { known: false, why: 'weak-geometry' }
  const cov = inverse(last.normal, 6)
  if (!cov) return { known: false, why: 'weak-geometry' }
  let ss = 0
  for (const q of inl) ss += err(pose, q) ** 2
  const noise = Math.max(1.2, Math.sqrt(ss / Math.max(1, 2 * inl.length - 6)))
  let varPos = (cov[0]! + cov[7]! + cov[14]!) * noise * noise
  const varRot = (cov[21]! + cov[28]! + cov[35]!) * noise * noise
  // the scan's own points are only known to a few centimetres, and they err together
  varPos += 0.03 * 0.03
  const fd = focalDoubtOf(photo.lens)
  if (fd > 0) varPos += dist(refine(pose, inl, withFocal(lens, 1 + fd)).state.pos, pose.pos) ** 2
  const doubt = radius90(varPos) * 1.5
  if (!(doubt < (opts.maxDoubt ?? 0.6))) return { known: false, why: 'weak-geometry' }
  const votes = new Map<number, number>()
  for (const q of inl) votes.set(q.frame, (votes.get(q.frame) ?? 0) + 1)
  const keyframes = [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([fi]) => index.frames[fi]!.id)
  const about: Vec3 = [0, 0, 0]
  for (const q of inl) for (let k = 0; k < 3; k++) about[k]! += q.X[k]! / inl.length
  // 1.5: the points of one scan err together, which the count of points does not show
  return { known: true, pose, doubt, turnDoubt: radius90(varRot) * 1.5, inliers: inl.length, keyframes, cov: Array.from(cov, v => v * noise * noise * 2.25), about, anchorVar: 0.03 * 0.03 }
}
