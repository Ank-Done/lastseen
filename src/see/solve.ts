// After the walk: the poses of all anchors in one frame of the house, from photos that each see two or more marks.
import type { Anchor, Lens, Pose, Vec3 } from '../model'
import type { CodeHit } from './codes'
import { add, apply, compose, dist, dot, eigSym, invert, inverse, nudge, project, qBetween, qFromAxes, qangle, qrot, solve, sub, unit, type P2 } from './math'
import { calibrateLens } from './lens'
import { asLens, bend, focalDoubtOf, k1DoubtOf, k1Of, markCorners, poseFromMarks, radius90, squarePose, straightHits, withFocal, type SureLens } from './pose'

export interface WalkPhoto { id: string; lens: Lens | SureLens; hits: CodeHit[] }
export interface AnchorMap {
  /** Anchors of the connected part, with pose and error (metres, holds 9 times out of 10: how far the anchor may be off within the map as a whole). */
  anchors: Anchor[]
  cameras: { id: string; pose: Pose }[]
  thrownOut: { id: string; why: string }[]
  /** Marks that no photo shows together with a mark of the connected part. */
  notConnected: string[]
  floor: 'mark-on-floor' | 'guessed-from-camera-height' | 'unknown'
  /** Root mean square of all corner residuals in pixels. */
  pixelError: number
  /** Lenses that were only guessed and could be measured from the walk itself, by picture size. Keep them for later photos of the same camera. */
  lenses: { width: number; height: number; lens: SureLens }[]
  /** One sentence for the person. */
  message: string
}

interface Obs { photo: number; anchor: number; corners: P2[]; lens: Lens; k1: number }
/** How far the lens may be tuned by the refinement: prior 1-sigma of the focal length (relative) and of k1; 0 holds it. */
interface Tune { focal: number; k1: number }
interface View { photo: WalkPhoto; marks: { id: string; size: number; /** Straightened. */ hit: CodeHit; /** As measured. */ raw: CodeHit; poses: Pose[] }[] }

const poseGap = (a: Pose, b: Pose, size: number): number => dist(a.pos, b.pos) / size + qangle(a.rot, b.rot) * 3

/**
 * `sizes`: outer edge of the black frame of every anchor, in metres, by id (or the anchors themselves).
 * `cameraHeight`: how high the phone is usually held; used only when no mark lies on the floor (default 1.45).
 */
export function solveAnchors(photos: WalkPhoto[], sizesIn: Record<string, number> | Anchor[], opts: { cameraHeight?: number } = {}): AnchorMap {
  const sizes: Record<string, number> = {}, names: Record<string, string> = {}
  if (Array.isArray(sizesIn)) for (const a of sizesIn) { sizes[a.id] = a.size; names[a.id] = a.name }
  else Object.assign(sizes, sizesIn)
  const thrownOut: { id: string; why: string }[] = []
  const lenses: AnchorMap['lenses'] = []
  const empty = (message: string, notConnected: string[] = []): AnchorMap => ({ anchors: [], cameras: [], thrownOut, notConnected, floor: 'unknown', pixelError: 0, lenses, message })

  // A guessed lens can be many per cent off, and the whole map with it. The walk itself shows marks at a slant
  // from many sides, which is what it takes to measure the lens.
  const guessed = new Map<string, WalkPhoto[]>()
  for (const p of photos) if ('lens' in p.lens && p.lens.from === 'guess') { const k = p.lens.lens.width + 'x' + p.lens.lens.height; guessed.set(k, [...(guessed.get(k) ?? []), p]) }
  if (guessed.size) {
    const better = new Map<WalkPhoto, SureLens>()
    for (const group of guessed.values()) {
      const l = asLens(group[0]!.lens)
      const cal = calibrateLens(group.map(p => ({ width: l.width, height: l.height, hits: p.hits.filter(h => h.kind === 'anchor') })))
      if (!cal) continue
      lenses.push({ width: l.width, height: l.height, lens: cal })
      for (const p of group) better.set(p, cal)
    }
    if (better.size) photos = photos.map(p => better.has(p) ? { ...p, lens: better.get(p)! } : p)
  }

  // every photo: its marks and both readings of each
  const allViews: View[] = []
  const everSeen = new Set<string>()
  for (const photo of photos) {
    const lens = asLens(photo.lens)
    const marks: View['marks'] = []
    const raw = photo.hits, straightened = straightHits(raw, lens, k1Of(photo.lens))
    for (let hi = 0; hi < raw.length; hi++) {
      const hit = straightened[hi]!
      if (hit.kind !== 'anchor') continue
      const size = sizes[hit.id]
      if (!(size! > 0) || marks.some(m => m.id === hit.id)) continue
      const sq = squarePose(hit.corners, lens, size!, Math.max(0.3, hit.sharp))
      if (!sq) continue
      everSeen.add(hit.id)
      marks.push({ id: hit.id, size: size!, hit, raw: raw[hi]!, poses: sq.other ? [sq.pose, sq.other.pose] : [sq.pose] })
    }
    if (marks.length >= 2) allViews.push({ photo, marks })
  }
  const known = Object.keys(sizes)
  if (!allViews.length) {
    return empty(everSeen.size
      ? 'No photo shows two marks together yet. Take photos in which two or more marks are visible at once.'
      : 'No mark was read in these photos.', known)
  }

  // The walk also shows how long the lens is and how much it bends, when all photos are from one camera and say
  // how unsure they are of their lens. A lens given as plain numbers is taken as exact.
  const first = asLens(allViews[0]!.photo.lens)
  const oneCamera = allViews.every(v => { const l = asLens(v.photo.lens); return l.width === first.width && l.height === first.height && Math.abs(l.fx / first.fx - 1) < 1e-6 && 'lens' in v.photo.lens })
  const tune: Tune = oneCamera && allViews.length >= 6
    ? { focal: Math.max(...allViews.map(v => focalDoubtOf(v.photo.lens))), k1: Math.max(...allViews.map(v => k1DoubtOf(v.photo.lens))) }
    : { focal: 0, k1: 0 }

  let views = allViews
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = solveOnce(views, sizes, tune)
    if (!r) return empty('The photos do not fit together. Take them again, closer to the marks.', known)
    // a photo is bad when one of its corners lies far from where all the other photos say it must be
    const bad = r.photoWorst.map((v, i) => ({ v, i })).filter(x => x.v > Math.max(3, 8 * r.medianRms))
    if (bad.length && attempt < 3 && bad.length < views.length) {
      const drop = new Set(bad.map(b => b.i))
      for (const b of bad) thrownOut.push({ id: views[b.i]!.photo.id, why: `a corner is ${b.v.toFixed(0)} pixels from where the other photos put it (blurred, a fold in the paper, or a mark was moved)` })
      views = views.filter((_, i) => !drop.has(i))
      if (!views.length) return empty('The photos do not fit together. Take them again, closer to the marks.', known)
      continue
    }
    if (tune.focal > 0 || tune.k1 > 0) {
      const old = views[0]!.photo.lens as SureLens
      const better: SureLens = {
        lens: withFocal(first, 1 + r.lens[0]!), from: 'marks',
        focalDoubt: tune.focal > 0 ? Math.max(0.003, Math.min(tune.focal, r.lensSd[0]!)) : old.focalDoubt,
        k1: k1Of(old) + r.lens[1]!, k1Doubt: tune.k1 > 0 ? Math.max(0.003, Math.min(tune.k1, r.lensSd[1]!)) : k1DoubtOf(old),
      }
      const at = lenses.findIndex(l => l.width === first.width && l.height === first.height)
      if (at >= 0) lenses[at]!.lens = better; else lenses.push({ width: first.width, height: first.height, lens: better })
    }
    return finish(r, views, sizes, names, known, thrownOut, opts.cameraHeight ?? 1.45, lenses)
  }
  return empty('The photos do not fit together.', known)
}

interface Solved { /** Change of the lens found: focal length (relative) and k1, with their 1-sigma. */ lens: number[]; lensSd: number[]; ids: string[]; anchors: Pose[]; cams: Pose[]; camView: number[]; photoWorst: number[]; medianRms: number; rms: number; variance: number[]; others: string[] }

function solveOnce(views: View[], sizes: Record<string, number>, tune: Tune): Solved | null {
  // relative poses of pairs of marks: for every pair the reading that most photos agree with
  const edges = new Map<string, { a: string; b: string; rel: Pose; photos: number }>()
  const cands = new Map<string, { photo: number; rel: Pose; first: boolean }[]>()
  views.forEach((v, pi) => {
    for (let i = 0; i < v.marks.length; i++) for (let j = 0; j < v.marks.length; j++) {
      const A = v.marks[i]!, B = v.marks[j]!
      if (!(A.id < B.id)) continue
      const key = A.id + '\n' + B.id
      const list = cands.get(key) ?? []
      A.poses.forEach((pa, ia) => B.poses.forEach((pb, ib) => list.push({ photo: pi, rel: compose(invert(pa), pb), first: ia === 0 && ib === 0 })))
      cands.set(key, list)
    }
  })
  for (const [key, list] of cands) {
    const [a, b] = key.split('\n') as [string, string]
    const size = Math.min(sizes[a]!, sizes[b]!)
    const photoSet = [...new Set(list.map(c => c.photo))]
    let best = list[0]!, bestScore = Infinity
    for (const c of list) {
      let score = c.first ? 0 : 0.5
      for (const p of photoSet) {
        if (p === c.photo) continue
        let m = Infinity
        for (const o of list) if (o.photo === p) m = Math.min(m, poseGap(c.rel, o.rel, size))
        score += Math.min(m, 20)
      }
      if (score < bestScore) { bestScore = score; best = c }
    }
    edges.set(key, { a, b, rel: best.rel, photos: photoSet.length })
  }
  // the connected part with the most marks
  const ids = [...new Set(views.flatMap(v => v.marks.map(m => m.id)))].sort()
  const near = new Map<string, { to: string; rel: Pose; photos: number }[]>()
  for (const id of ids) near.set(id, [])
  for (const e of edges.values()) { near.get(e.a)!.push({ to: e.b, rel: e.rel, photos: e.photos }); near.get(e.b)!.push({ to: e.a, rel: invert(e.rel), photos: e.photos }) }
  const partOf = new Map<string, number>()
  const parts: string[][] = []
  for (const id of ids) {
    if (partOf.has(id)) continue
    const part: string[] = [], queue = [id]
    partOf.set(id, parts.length)
    while (queue.length) { const x = queue.pop()!; part.push(x); for (const n of near.get(x)!) if (!partOf.has(n.to)) { partOf.set(n.to, parts.length); queue.push(n.to) } }
    parts.push(part)
  }
  parts.sort((p, q) => q.length - p.length)
  const main = parts[0]!
  const others = parts.slice(1).flat()
  const root = main.slice().sort((p, q) => near.get(q)!.length - near.get(p)!.length || (p < q ? -1 : 1))[0]!
  const poseOf = new Map<string, Pose>([[root, { pos: [0, 0, 0], rot: [0, 0, 0, 1] }]])
  const queue = [root]
  while (queue.length) {
    const x = queue.shift()!
    const links = near.get(x)!.slice().sort((p, q) => q.photos - p.photos)
    for (const n of links) if (!poseOf.has(n.to)) { poseOf.set(n.to, compose(poseOf.get(x)!, n.rel)); queue.push(n.to) }
  }
  const order = [root, ...main.filter(i => i !== root).sort()]
  const index = new Map(order.map((id, i) => [id, i]))
  const anchors = order.map(id => poseOf.get(id)!)

  // cameras
  const cams: Pose[] = [], camView: number[] = []
  const obs: Obs[] = []
  views.forEach((v, vi) => {
    const mine = v.marks.filter(m => index.has(m.id))
    if (mine.length < 2) return
    const fix = poseFromMarks(mine.map(m => m.hit), asLens(v.photo.lens), mine.map(m => ({ id: m.id, name: m.id, size: m.size, pose: anchors[index.get(m.id)!]! })))
    // only a start for the refinement below; the anchors are still rough here, so a poor fit says nothing yet
    const pose = fix.ok ? fix.pose : compose(anchors[index.get(mine[0]!.id)!]!, invert(mine[0]!.poses[0]!))
    const ci = cams.length
    cams.push(pose); camView.push(vi)
    for (const m of mine) obs.push({ photo: ci, anchor: index.get(m.id)!, corners: m.raw.corners, lens: asLens(v.photo.lens), k1: k1Of(v.photo.lens) })
  })
  if (!cams.length) return null

  const corners = order.map(id => markCorners(sizes[id]!))
  const nA = anchors.length, nC = cams.length
  const dimP = 6 * (nA - 1) + 6 * nC, dim = dimP + 2             // the last two: focal length and bending of the lens
  const HUBER = 2, S0 = 0.3
  const prior = [tune.focal > 0 ? (S0 / tune.focal) ** 2 : 0, tune.k1 > 0 ? (S0 / tune.k1) ** 2 : 0]
  const resid = (o: Obs, pa: Pose, pc: Pose, out: Float64Array, gl: number[]) => {
    const inv = invert(pc), pts = corners[o.anchor]!
    const lens = gl[0] ? withFocal(o.lens, 1 + gl[0]) : o.lens, k1 = o.k1 + gl[1]!
    for (let k = 0; k < 4; k++) {
      let uv = project(lens, apply(inv, apply(pa, pts[k]!)))
      if (!uv) { out[k * 2] = 500; out[k * 2 + 1] = 500; continue }
      if (k1) uv = bend(lens, uv, k1)
      out[k * 2] = uv[0] - o.corners[k]![0]; out[k * 2 + 1] = uv[1] - o.corners[k]![1]
    }
  }
  const total = (A: Pose[], C: Pose[], gl: number[]) => {
    const r = new Float64Array(8)
    let c = prior[0]! * gl[0]! * gl[0]! + prior[1]! * gl[1]! * gl[1]!
    for (const o of obs) { resid(o, A[o.anchor]!, C[o.photo]!, r, gl); for (let k = 0; k < 8; k++) { const a = Math.abs(r[k]!); c += a <= HUBER ? a * a : HUBER * (2 * a - HUBER) } }
    return c
  }
  let A = anchors, C = cams, GL = [0, 0]
  let cost = total(A, C, GL), lambda = 1e-3
  const JTJ = new Float64Array(dim * dim), g = new Float64Array(dim)
  const build = () => {
    JTJ.fill(0); g.fill(0)
    const r0 = new Float64Array(8), rp = new Float64Array(8), rm = new Float64Array(8), d = new Float64Array(6)
    const NC = 14
    const J = new Float64Array(8 * NC), cols = new Int32Array(NC)
    const eps = 1e-6
    for (let k = 0; k < 2; k++) {
      // held still: a one on the diagonal keeps the matrix solvable and the step zero
      if (prior[k]! > 0) { JTJ[(dimP + k) * dim + dimP + k] = prior[k]!; g[dimP + k] = prior[k]! * GL[k]! } else JTJ[(dimP + k) * dim + dimP + k] = 1
    }
    for (const o of obs) {
      const pa = A[o.anchor]!, pc = C[o.photo]!
      resid(o, pa, pc, r0, GL)
      for (let k = 0; k < 2; k++) {
        cols[12 + k] = prior[k]! > 0 ? dimP + k : -1
        if (prior[k]! > 0) {
          const h = k === 0 ? 1e-5 : 1e-5, up = GL.slice(), dn = GL.slice()
          up[k]! += h; dn[k]! -= h
          resid(o, pa, pc, rp, up); resid(o, pa, pc, rm, dn)
          for (let i = 0; i < 8; i++) J[i * NC + 12 + k] = (rp[i]! - rm[i]!) / (2 * h)
        }
      }
      const ca = o.anchor === 0 ? -1 : 6 * (o.anchor - 1), cc = 6 * (nA - 1) + 6 * o.photo
      for (let k = 0; k < 6; k++) {
        cols[k] = ca < 0 ? -1 : ca + k; cols[6 + k] = cc + k
        if (ca >= 0) {
          d.fill(0); d[k] = eps; resid(o, nudge(pa, d), pc, rp, GL)
          d[k] = -eps; resid(o, nudge(pa, d), pc, rm, GL)
          for (let i = 0; i < 8; i++) J[i * NC + k] = (rp[i]! - rm[i]!) / (2 * eps)
        }
        d.fill(0); d[k] = eps; resid(o, pa, nudge(pc, d), rp, GL)
        d[k] = -eps; resid(o, pa, nudge(pc, d), rm, GL)
        for (let i = 0; i < 8; i++) J[i * NC + 6 + k] = (rp[i]! - rm[i]!) / (2 * eps)
      }
      for (let i = 0; i < 8; i++) {
        const a = Math.abs(r0[i]!), w = a <= HUBER ? 1 : HUBER / a
        for (let p = 0; p < NC; p++) {
          const cp = cols[p]!
          if (cp < 0) continue
          const jp = J[i * NC + p]! * w
          g[cp]! += jp * r0[i]!
          for (let q = 0; q < NC; q++) { const cq = cols[q]!; if (cq >= 0) JTJ[cp * dim + cq]! += jp * J[i * NC + q]! }
        }
      }
    }
  }
  const stepAll = (dx: Float64Array): [Pose[], Pose[], number[]] => [
    A.map((p, i) => i === 0 ? p : nudge(p, dx, 6 * (i - 1))),
    C.map((p, i) => nudge(p, dx, 6 * (nA - 1) + 6 * i)),
    [prior[0]! > 0 ? Math.max(-0.5, Math.min(1, GL[0]! + dx[dimP]!)) : 0, prior[1]! > 0 ? Math.max(-0.5, Math.min(0.5, GL[1]! + dx[dimP + 1]!)) : 0],
  ]
  for (let it = 0; it < 40; it++) {
    build()
    let improved = false
    for (let tries = 0; tries < 8; tries++) {
      const M = Float64Array.from(JTJ)
      for (let a = 0; a < dim; a++) M[a * dim + a]! += lambda * (JTJ[a * dim + a]! + 1e-9)
      const dx = solve(M, g, dim)
      if (!dx) { lambda *= 10; continue }
      for (let a = 0; a < dim; a++) dx[a] = -dx[a]!
      const [A2, C2, G2] = stepAll(dx)
      const c2 = total(A2, C2, G2)
      if (Number.isFinite(c2) && c2 < cost) {
        const gain = cost - c2
        A = A2; C = C2; GL = G2; cost = c2; lambda = Math.max(lambda / 5, 1e-10); improved = true
        if (gain < 1e-9 * (1 + cost)) it = 1000
        break
      }
      lambda *= 6
    }
    if (!improved) break
  }
  build()
  // per photo and overall
  const sum = new Float64Array(nC), cnt = new Float64Array(nC), r = new Float64Array(8)
  let all = 0
  const photoWorst: number[] = new Array(views.length).fill(0)
  for (const o of obs) {
    resid(o, A[o.anchor]!, C[o.photo]!, r, GL)
    for (let k = 0; k < 8; k++) { sum[o.photo]! += r[k]! * r[k]!; cnt[o.photo]!++; all += r[k]! * r[k]! }
    for (let k = 0; k < 4; k++) photoWorst[camView[o.photo]!] = Math.max(photoWorst[camView[o.photo]!]!, Math.hypot(r[2 * k]!, r[2 * k + 1]!))
  }
  const list: number[] = []
  for (let c = 0; c < nC; c++) list.push(Math.sqrt(sum[c]! / Math.max(1, cnt[c]!)))
  list.sort((a, b) => a - b)
  const medianRms = list[list.length >> 1] ?? 0
  const m = obs.length * 8
  const rms = Math.sqrt(all / m)
  // how well is each anchor known? Diagonal blocks of the inverse normal matrix, times the noise.
  const variance: number[] = new Array(nA).fill(0)
  const noise = Math.max(0.3, m > dim ? Math.sqrt(all / (m - dim)) : rms)
  const cov = dim > 0 ? inverse(JTJ, dim) : null
  const shape = cov ? shapeVariance(A.map(p => p.pos), cov, dim) : null
  for (let i = 0; i < nA; i++) {
    if (shape) { variance[i] = shape[i]! * noise * noise; continue }
    if (i === 0) continue
    const o = 6 * (i - 1)
    variance[i] = cov ? (cov[o * dim + o]! + cov[(o + 1) * dim + o + 1]! + cov[(o + 2) * dim + o + 2]!) * noise * noise : Infinity
  }
  const lensSd = [0, 1].map(k => cov && prior[k]! > 0 ? Math.sqrt(Math.max(0, cov[(dimP + k) * dim + dimP + k]!)) * noise : 0)
  return { lens: GL, lensSd, ids: order, anchors: A, cams: C, camView, photoWorst, medianRms, rms, variance, others }
}

/**
 * How well is the shape of the map known? The solver holds the first anchor still, so the plain variances of a far
 * anchor mostly tell how unsure the first anchor's direction is, which is no error of the map. This takes out
 * what moving or turning the whole map would explain and returns, per anchor, the variance that is left (sum of the
 * three directions, per square pixel of noise). Null for fewer than three anchors or anchors on one line.
 */
function shapeVariance(pos: Vec3[], cov: Float64Array, dim: number): number[] | null {
  const n = pos.length, m = 3 * n
  if (n < 3) return null
  const S = new Float64Array(m * m)
  for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    S[(3 * i + a) * m + 3 * j + b] = cov[(6 * (i - 1) + a) * dim + 6 * (j - 1) + b]!
  }
  const c: Vec3 = [0, 0, 0]
  for (const p of pos) { c[0] += p[0] / n; c[1] += p[1] / n; c[2] += p[2] / n }
  const G = new Float64Array(m * 6)
  pos.forEach((p, i) => {
    const d = sub(p, c)
    for (let a = 0; a < 3; a++) G[(3 * i + a) * 6 + a] = 1
    G[(3 * i + 1) * 6 + 3] = -d[2]; G[(3 * i + 2) * 6 + 3] = d[1]          // turn about x
    G[(3 * i) * 6 + 4] = d[2]; G[(3 * i + 2) * 6 + 4] = -d[0]              // about y
    G[(3 * i) * 6 + 5] = -d[1]; G[(3 * i + 1) * 6 + 5] = d[0]              // about z
  })
  const GtG = new Float64Array(36)
  for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) { let v = 0; for (let k = 0; k < m; k++) v += G[k * 6 + a]! * G[k * 6 + b]!; GtG[a * 6 + b] = v }
  const eig = eigSym(GtG, 6)
  if (!(eig.val[0]! > 1e-9 * eig.val[5]!)) return null
  const inv = inverse(GtG, 6)
  if (!inv) return null
  const P = new Float64Array(m * m)
  for (let k = 0; k < m; k++) for (let l = 0; l < m; l++) {
    let v = 0
    for (let a = 0; a < 6; a++) { let w = 0; for (let b = 0; b < 6; b++) w += inv[a * 6 + b]! * G[l * 6 + b]!; v += G[k * 6 + a]! * w }
    P[k * m + l] = (k === l ? 1 : 0) - v
  }
  const out: number[] = new Array(n).fill(0)
  const row = new Float64Array(m)
  for (let k = 0; k < m; k++) {
    for (let b = 0; b < m; b++) { let v = 0; for (let a = 0; a < m; a++) v += P[k * m + a]! * S[a * m + b]!; row[b] = v }
    let d = 0
    for (let b = 0; b < m; b++) d += row[b]! * P[k * m + b]!
    out[Math.floor(k / 3)]! += d
  }
  return out
}

function finish(r: Solved, views: View[], sizes: Record<string, number>, names: Record<string, string>, known: string[],
  thrownOut: { id: string; why: string }[], cameraHeight: number, lenses: AnchorMap['lenses']): AnchorMap {
  // which way is up? A mark on a wall has its top up; a mark lying flat has its face up.
  const camUp = unit(r.cams.reduce<Vec3>((s, c) => add(s, qrot(c.rot, [0, 1, 0])), [0, 0, 0]))
  const axes: Vec3[] = []
  for (const p of r.anchors) { axes.push(qrot(p.rot, [0, 1, 0]), qrot(p.rot, [0, 0, 1])) }
  let up = camUp, votes = 0
  const COS = Math.cos(12 * Math.PI / 180)
  for (const cand of axes) {
    if (dot(cand, camUp) < 0.5) continue
    let n = 0
    let s: Vec3 = [0, 0, 0]
    for (let i = 0; i < r.anchors.length; i++) {
      const y = axes[2 * i]!, z = axes[2 * i + 1]!
      const ax = dot(y, cand) > dot(z, cand) ? y : z
      if (dot(ax, cand) > COS) { n++; s = add(s, ax) }
    }
    if (n > votes) { votes = n; up = unit(s) }
  }
  // turn so that up is +y; then about y so that the first anchor's face (or top, if it lies flat) looks along +z
  const tilt = qBetween(up, [0, 1, 0])
  const first = r.anchors[0]!
  let face = qrot(tilt, qrot(first.rot, [0, 0, 1]))
  if (Math.hypot(face[0], face[2]) < 0.5) face = qrot(tilt, qrot(first.rot, [0, 1, 0]))
  const fz = unit([face[0], 0, face[2]])
  const heading = qFromAxes([fz[2], 0, -fz[0]], [0, 1, 0])           // columns x, y, z = (fz x up..., up, fz)
  const turn: Pose = compose({ pos: [0, 0, 0], rot: invert({ pos: [0, 0, 0], rot: heading }).rot }, { pos: [0, 0, 0], rot: tilt })
  const turned = (p: Pose) => compose(turn, p)
  let anchors = r.anchors.map(turned), cams = r.cams.map(turned)
  // the floor
  const heights = cams.map(c => c.pos[1]).sort((a, b) => a - b)
  const camY = heights[heights.length >> 1]!
  let floorY: number, floor: AnchorMap['floor']
  const flat = anchors.filter(a => qrot(a.rot, [0, 0, 1])[1] > 0.96 && a.pos[1] < camY - 1.05).map(a => a.pos[1]).sort((a, b) => a - b)
  if (flat.length) { floorY = flat[0]!; floor = 'mark-on-floor' }
  else { floorY = camY - cameraHeight; floor = 'guessed-from-camera-height' }
  const lift: Vec3 = [-anchors[0]!.pos[0], -floorY, -anchors[0]!.pos[2]]
  const moved = (p: Pose): Pose => ({ pos: add(p.pos, lift), rot: p.rot })
  anchors = anchors.map(moved); cams = cams.map(moved)

  let fd = 0
  for (const v of views) fd += focalDoubtOf(v.photo.lens) / views.length
  const errs = r.ids.map((_, i) => radius90(r.variance[i]! + (dist(anchors[i]!.pos, anchors[0]!.pos) * fd * 0.5) ** 2))
  if (!(errs[0]! > 0)) {                                   // two anchors only: the first is the frame itself
    const smallest = Math.min(...errs.slice(1).filter(Number.isFinite), 0.02)
    errs[0] = Number.isFinite(smallest) ? smallest / 2 : 0.005
  }
  const out: Anchor[] = r.ids.map((id, i) => ({ id, name: names[id] ?? id, size: sizes[id]!, pose: anchors[i]!, error: errs[i]! }))
  const inMap = new Set(r.ids)
  const notConnected = known.filter(id => !inMap.has(id))
  for (const id of r.others) if (!notConnected.includes(id)) notConnected.push(id)
  const name = (id: string) => `"${names[id] ?? id}"`
  let message = `${out.length} marks placed from ${r.cams.length} photos, to about ${(Math.max(...errs) * 100).toFixed(0)} cm.`
  if (notConnected.length === 1) message += ` Mark ${name(notConnected[0]!)} is not connected yet: take a photo that shows it together with another mark.`
  else if (notConnected.length > 1) message += ` Marks ${notConnected.map(name).join(', ')} are not connected yet: take photos that show each of them together with a mark that is already placed.`
  if (floor === 'guessed-from-camera-height') message += ' The height of the floor is a guess from how high the phone was held; a mark lying on the floor makes it exact.'
  if (lenses.length) message += ' The lens was measured from these photos.'
  else if (fd > 0.08) message += ' The lens of the camera is only guessed, which makes all distances less sure.'
  if (thrownOut.length) message += ` ${thrownOut.length} photo${thrownOut.length > 1 ? 's were' : ' was'} left out.`
  return { anchors: out, cameras: r.cams.map((_, i) => ({ id: views[r.camView[i]!]!.photo.id, pose: cams[i]! })), thrownOut, notConnected, floor, pixelError: r.rms, lenses, message }
}
