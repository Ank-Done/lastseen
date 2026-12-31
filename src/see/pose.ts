// Where is the camera? From the corners of one or more marks whose place in the house is known.
import type { Anchor, Lens, Pose, Vec3 } from '../model'
import type { CodeHit } from './codes'
import { apply, compose, dist, dot, fit, homography, invert, inverse, nearestRotation, nudge, project, qBetween, qangle, qmul, qrot, qunit, unit, type P2 } from './math'

export interface SureLens {
  lens: Lens
  /** Relative 1-sigma of the focal length. */
  focalDoubt: number
  from: 'exif' | 'marks' | 'guess'
  /**
   * How the lens bends the picture: a point at distance r from the middle (in focal lengths) lands at
   * r * (1 + k1 * r * r). Phones straighten their pictures; what is left is around 0.02. Absent: 0.
   */
  k1?: number
  /** 1-sigma of k1. Absent: 0.02, what a phone typically leaves. `solveAnchors` measures both from a walk. */
  k1Doubt?: number
}
export const k1Of = (l: Lens | SureLens): number => ('lens' in l ? l.k1 ?? 0 : 0)
export const k1DoubtOf = (l: Lens | SureLens): number => ('lens' in l ? l.k1Doubt ?? 0.02 : 0)
/** Where a point of a straight picture lands in the bent one. */
export function bend(lens: Lens, p: P2, k1: number): P2 {
  const x = (p[0] - lens.cx) / lens.fx, y = (p[1] - lens.cy) / lens.fy, s = 1 + k1 * (x * x + y * y)
  return [lens.cx + lens.fx * x * s, lens.cy + lens.fy * y * s]
}
/** The other way: a pixel of the picture as the lens gave it, to where a lens without bending would have put it. */
export function unbend(lens: Lens, p: P2, k1: number): P2 {
  if (!k1) return p
  const xd = (p[0] - lens.cx) / lens.fx, yd = (p[1] - lens.cy) / lens.fy
  let x = xd, y = yd
  for (let i = 0; i < 8; i++) { const s = 1 + k1 * (x * x + y * y); x = xd / s; y = yd / s }
  return [lens.cx + lens.fx * x, lens.cy + lens.fy * y]
}
/** The hits with their corners straightened by `k1`. */
export function straightHits(hits: CodeHit[], lens: Lens, k1: number): CodeHit[] {
  return k1 ? hits.map(h => ({ ...h, corners: h.corners.map(c => unbend(lens, c, k1)) as CodeHit['corners'] })) : hits
}
export const asLens = (l: Lens | SureLens): Lens => ('lens' in l ? l.lens : l)
export const focalDoubtOf = (l: Lens | SureLens): number => ('lens' in l ? l.focalDoubt : 0)
export const withFocal = (l: Lens, k: number): Lens => ({ ...l, fx: l.fx * k, fy: l.fy * k })

/** Corners of a mark in its own frame, in the order of CodeHit.corners. */
export const markCorners = (size: number): Vec3[] => { const h = size / 2; return [[-h, h, 0], [h, h, 0], [h, -h, 0], [-h, -h, 0]] }

/**
 * 90 % radius from the sum of the variances of the three directions. 1.65 would be exact when the error lies along
 * one line (the usual case: along the view) and generous for a ball; 1.8 leaves room for what the model does not
 * know (errors that are not bell-shaped). Tested: see pose.test.ts.
 */
export const radius90 = (variance: number): number => 1.8 * Math.sqrt(Math.max(variance, 0))

export interface SquareFit {
  /** Mark to camera. */
  pose: Pose
  /** Root mean square of the corner residuals in pixels. */
  rms: number
  /** The other reading of a flat mark, when the corners cannot tell the two apart. */
  other?: { pose: Pose; rms: number }
  /** Variance of the mark's middle in the camera frame (sum over three directions), per square pixel of corner noise. */
  spread: number
}

const BEHIND = 1e4
function cornerResiduals(lens: Lens, pts: Vec3[], obs: P2[], toCam: (p: Vec3) => Vec3, out: number[]): void {
  for (let i = 0; i < pts.length; i++) {
    const uv = project(lens, toCam(pts[i]!))
    if (!uv) { out.push(BEHIND, BEHIND); continue }
    out.push(uv[0] - obs[i]![0], uv[1] - obs[i]![1])
  }
}

/** Pose of one square mark relative to the camera, from its four corners. `sigma`: corner noise in pixels. */
export function squarePose(corners: P2[], lens: Lens, size: number, sigma = 0.3): SquareFit | null {
  const obj = markCorners(size)
  const flat = obj.map(p => [p[0], p[1]] as P2)
  const seen = corners.map(p => [(p[0] - lens.cx) / lens.fx, -(p[1] - lens.cy) / lens.fy] as P2)
  const H = homography(flat, seen)
  if (!H) return null
  const h1: Vec3 = [H[0]!, H[3]!, H[6]!], h2: Vec3 = [H[1]!, H[4]!, H[7]!], h3: Vec3 = [H[2]!, H[5]!, H[8]!]
  let lam = 1 / Math.sqrt(Math.hypot(...h1) * Math.hypot(...h2))
  if (!Number.isFinite(lam)) return null
  if (h3[2] * lam < 0) lam = -lam
  const r1: Vec3 = [h1[0] * lam, h1[1] * lam, -h1[2] * lam], r2: Vec3 = [h2[0] * lam, h2[1] * lam, -h2[2] * lam]
  const t: Vec3 = [h3[0] * lam, h3[1] * lam, -h3[2] * lam]
  const r3: Vec3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]]
  const start: Pose = { pos: t, rot: nearestRotation([r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]]) }
  const refine = (p0: Pose) => fit(p0, 6, (p, d) => nudge(p, d), p => { const o: number[] = []; cornerResiduals(lens, obj, corners, v => apply(p, v), o); return o }, { iterations: 25 })
  const A = refine(start)
  if (!Number.isFinite(A.cost) || A.cost > BEHIND) return null
  // the mirror reading: the mark tilted the other way about the line of sight
  const n = qrot(A.state.rot, [0, 0, 1]), c = unit(A.state.pos)
  const n2 = unit([2 * dot(n, c) * c[0] - n[0], 2 * dot(n, c) * c[1] - n[1], 2 * dot(n, c) * c[2] - n[2]])
  const B = refine({ pos: A.state.pos, rot: qunit(qmul(qBetween(n, n2), A.state.rot)) })
  let best = A, second: typeof A | null = B
  if (!Number.isFinite(B.cost) || qangle(A.state.rot, B.state.rot) < 0.035) second = null
  else if (B.cost < A.cost) { best = B; second = A }
  const rms = (cost: number) => Math.sqrt(cost / 8)
  const cov = inverse(best.normal, 6)
  const spread = cov ? cov[0]! + cov[7]! + cov[14]! : Infinity
  const out: SquareFit = { pose: best.state, rms: rms(best.cost), spread }
  if (second && second.cost - best.cost < 12 * sigma * sigma) out.other = { pose: second.state, rms: rms(second.cost) }
  return out
}

export type CameraFix =
  | {
    ok: true
    /** Camera to house. */
    pose: Pose
    /** Radius in metres that holds the camera's true place 9 times out of 10. */
    doubt: number
    /** The same for its direction, in radians. */
    turnDoubt: number
    /** Ids of the anchors used. */
    used: string[]
    /** Root mean square of the corner residuals in pixels. */
    pixelError: number
    /** Set when one flat mark allows two places and the picture cannot tell which. `doubt` then covers both. */
    other?: Pose
    /** For `placeThing`: how the pose errs from pixel noise (6 x 6: place in the house, turn in the camera's frame). */
    cov: number[]
    /** Middle of the anchors used, and the variance their own errors add. */
    about: Vec3
    anchorVar: number
  }
  | { ok: false; why: 'no-known-anchor' | 'too-small' | 'does-not-fit' }

interface Seen { hit: CodeHit; anchor: Anchor & { pose: Pose }; pts: Vec3[]; side: number }

function refineCamera(start: Pose, lens: Lens, seen: Seen[]) {
  return fit(start, 6, (p, d) => nudge(p, d), p => {
    const inv = invert(p), o: number[] = []
    for (const s of seen) cornerResiduals(lens, s.pts, s.hit.corners, v => apply(inv, apply(s.anchor.pose, v)), o)
    return o
  }, { iterations: 30 })
}

/** The camera's pose in the house from the anchors it sees. */
export function poseFromMarks(hits: CodeHit[], lensIn: Lens | SureLens, anchors: Anchor[]): CameraFix {
  const lens = asLens(lensIn)
  hits = straightHits(hits, lens, k1Of(lensIn))
  const seen: Seen[] = []
  for (const hit of hits) {
    if (hit.kind !== 'anchor') continue
    const a = anchors.find(x => x.id === hit.id)
    if (!a || !a.pose || !(a.size > 0)) continue
    if (seen.some(s => s.anchor.id === a.id)) continue          // the same code twice in one picture: trust neither copy more
    const c = hit.corners
    const side = (Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) + Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]) +
      Math.hypot(c[3][0] - c[2][0], c[3][1] - c[2][1]) + Math.hypot(c[0][0] - c[3][0], c[0][1] - c[3][1])) / 4
    seen.push({ hit, anchor: a as Anchor & { pose: Pose }, pts: markCorners(a.size), side })
  }
  if (!seen.length) return { ok: false, why: 'no-known-anchor' }
  seen.sort((a, b) => b.side - a.side)
  if (seen[0]!.side < 14) return { ok: false, why: 'too-small' }
  const sigma = Math.max(0.25, ...seen.map(s => s.hit.sharp))
  // starts: both readings of the largest marks
  const starts: Pose[] = []
  let single: SquareFit | null = null
  for (const s of seen.slice(0, 2)) {
    const sq = squarePose(s.hit.corners, lens, s.anchor.size, sigma)
    if (!sq) continue
    if (!single) single = sq
    starts.push(compose(s.anchor.pose, invert(sq.pose)))
    if (sq.other) starts.push(compose(s.anchor.pose, invert(sq.other.pose)))
  }
  if (!starts.length || !single) return { ok: false, why: 'does-not-fit' }
  const fits = starts.map(s => refineCamera(s, lens, seen)).filter(f => Number.isFinite(f.cost)).sort((a, b) => a.cost - b.cost)
  const best = fits[0]
  if (!best) return { ok: false, why: 'does-not-fit' }
  const m = seen.length * 8
  const rms = Math.sqrt(best.cost / m)
  if (rms > Math.max(2.5, 8 * sigma)) return { ok: false, why: 'does-not-fit' }
  const cov = inverse(best.normal, 6)
  if (!cov) return { ok: false, why: 'does-not-fit' }
  const noise = Math.max(sigma, m > 8 ? rms * Math.sqrt(m / (m - 6)) : rms)
  let varPos = (cov[0]! + cov[7]! + cov[14]!) * noise * noise
  const varRot = (cov[21]! + cov[28]! + cov[35]!) * noise * noise
  // the lens: solve again with a longer focal length and see how far the camera moves
  const fd = focalDoubtOf(lensIn)
  if (fd > 0) {
    const alt = refineCamera(best.state, withFocal(lens, 1 + fd), seen)
    varPos += dist(alt.state.pos, best.state.pos) ** 2
  }
  // the bending of the lens is only known so well: straighten a little more and see how far the camera moves
  const kd = k1DoubtOf(lensIn)
  if (kd > 0) {
    const bent = seen.map(s => ({ ...s, hit: { ...s.hit, corners: s.hit.corners.map(c => unbend(lens, c, kd)) as CodeHit['corners'] } }))
    varPos += dist(refineCamera(best.state, lens, bent).state.pos, best.state.pos) ** 2
  }
  // the anchors themselves are only known so well
  let va = 0
  for (const s of seen) va += ((s.anchor.error ?? 0) / 1.65) ** 2
  varPos += va / (seen.length * seen.length)
  const about: Vec3 = [0, 0, 0]
  for (const s of seen) for (let k = 0; k < 3; k++) about[k]! += s.anchor.pose.pos[k]! / seen.length
  const fix: CameraFix = {
    ok: true, pose: best.state, doubt: radius90(varPos), turnDoubt: radius90(varRot), used: seen.map(s => s.anchor.id), pixelError: rms,
    cov: Array.from(cov, v => v * noise * noise), about, anchorVar: va / (seen.length * seen.length),
  }
  if (seen.length === 1) {
    const rival = fits.find(f => f !== best && qangle(f.state.rot, best.state.rot) > 0.035 && f.cost - best.cost < 12 * sigma * sigma)
    if (rival) { fix.other = rival.state; fix.doubt += dist(rival.state.pos, best.state.pos) }
  }
  return fix
}

/** Variance of a mark's middle seen from the camera, in square metres, for a corner noise of `sigma` pixels and a lens doubt. */
export function markSpread(sq: SquareFit, sigma: number, focalDoubt: number): number {
  const d = Math.hypot(...sq.pose.pos)
  return sq.spread * sigma * sigma + (d * focalDoubt) ** 2
}
