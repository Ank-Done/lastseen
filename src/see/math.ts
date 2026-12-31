// Small linear algebra for src/see. Row-major 3x3 matrices as number[9]. No dependency.
import type { Lens, Pose, Quat, Vec3 } from '../model'

export type P2 = [number, number]
export type Mat3 = number[]

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2])
export const unit = (a: Vec3): Vec3 => { const n = norm(a) || 1; return [a[0] / n, a[1] / n, a[2] / n] }
export const dist = (a: Vec3, b: Vec3): number => norm(sub(a, b))

// ---- quaternions (x, y, z, w) ----
export const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
export const qconj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]
export const qunit = (q: Quat): Quat => { const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n] }
export function qrot(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0])
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]
}
/** Rotation vector (axis times angle) to quaternion. */
export function qexp(r: Vec3): Quat {
  const a = norm(r)
  if (a < 1e-12) return qunit([r[0] / 2, r[1] / 2, r[2] / 2, 1])
  const s = Math.sin(a / 2) / a
  return [r[0] * s, r[1] * s, r[2] * s, Math.cos(a / 2)]
}
/** Angle in radians between two rotations. */
export function qangle(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  return 2 * Math.acos(Math.min(1, d))
}
export function qToMat(q: Quat): Mat3 {
  const [x, y, z, w] = q
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ]
}
export function qFromMat(m: Mat3): Quat {
  const m00 = m[0]!, m01 = m[1]!, m02 = m[2]!, m10 = m[3]!, m11 = m[4]!, m12 = m[5]!, m20 = m[6]!, m21 = m[7]!, m22 = m[8]!
  const t = m00 + m11 + m22
  let q: Quat
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4] }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s] }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s] }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s] }
  return qunit(q)
}
/** Rotation whose columns are the given axes (they are made orthonormal first: x kept, then y). */
export function qFromAxes(x: Vec3, y: Vec3): Quat {
  const ex = unit(x)
  const ez = unit(cross(ex, y))
  const ey = cross(ez, ex)
  return qFromMat([ex[0], ey[0], ez[0], ex[1], ey[1], ez[1], ex[2], ey[2], ez[2]])
}
/** Shortest rotation that turns unit vector a into unit vector b. */
export function qBetween(a: Vec3, b: Vec3): Quat {
  const c = cross(a, b), d = dot(a, b)
  if (d < -0.999999) { const o = Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]); const u = unit(o); return [u[0], u[1], u[2], 0] }
  return qunit([c[0], c[1], c[2], 1 + d])
}

// ---- poses ----
export const IDENTITY: Pose = { pos: [0, 0, 0], rot: [0, 0, 0, 1] }
export const apply = (p: Pose, v: Vec3): Vec3 => add(qrot(p.rot, v), p.pos)
/** a after b: x -> a(b(x)). */
export const compose = (a: Pose, b: Pose): Pose => ({ pos: apply(a, b.pos), rot: qunit(qmul(a.rot, b.rot)) })
export function invert(p: Pose): Pose { const r = qconj(p.rot); return { pos: scale(qrot(r, p.pos), -1), rot: r } }
/** Small change of a pose: first three numbers move it, last three turn it (rotation vector, in the pose's own frame). */
export const nudge = (p: Pose, d: ArrayLike<number>, o = 0): Pose => ({
  pos: [p.pos[0] + d[o]!, p.pos[1] + d[o + 1]!, p.pos[2] + d[o + 2]!],
  rot: qunit(qmul(p.rot, qexp([d[o + 3]!, d[o + 4]!, d[o + 5]!]))),
})

// ---- camera ----
/** Point in the camera's own frame to pixels. Null behind the camera. */
export function project(lens: Lens, pc: Vec3): P2 | null {
  const d = -pc[2]
  if (d <= 1e-9) return null
  return [lens.cx + lens.fx * pc[0] / d, lens.cy - lens.fy * pc[1] / d]
}
/** Direction (not unit, depth 1) of a pixel in the camera's own frame. */
export const ray = (lens: Lens, p: P2): Vec3 => [(p[0] - lens.cx) / lens.fx, -(p[1] - lens.cy) / lens.fy, -1]

// ---- linear systems ----
/** Solves A x = b for a square A (row-major, n*n). Returns null when singular. */
export function solve(A: Float64Array | number[], b: Float64Array | number[], n: number): Float64Array | null {
  const M = new Float64Array(n * (n + 1))
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) M[i * (n + 1) + j] = A[i * n + j]!; M[i * (n + 1) + n] = b[i]! }
  const w = n + 1
  for (let c = 0; c < n; c++) {
    let best = c, bv = Math.abs(M[c * w + c]!)
    for (let r = c + 1; r < n; r++) { const v = Math.abs(M[r * w + c]!); if (v > bv) { bv = v; best = r } }
    if (bv < 1e-300) return null
    if (best !== c) for (let j = c; j < w; j++) { const t = M[c * w + j]!; M[c * w + j] = M[best * w + j]!; M[best * w + j] = t }
    const piv = M[c * w + c]!
    for (let r = c + 1; r < n; r++) {
      const f = M[r * w + c]! / piv
      if (f === 0) continue
      for (let j = c; j < w; j++) M[r * w + j]! -= f * M[c * w + j]!
    }
  }
  const x = new Float64Array(n)
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i * w + n]!
    for (let j = i + 1; j < n; j++) s -= M[i * w + j]! * x[j]!
    x[i] = s / M[i * w + i]!
  }
  for (let i = 0; i < n; i++) if (!Number.isFinite(x[i]!)) return null
  return x
}
/** Inverse of a square matrix (Gauss-Jordan), or null. */
export function inverse(A: Float64Array | number[], n: number): Float64Array | null {
  const w = 2 * n
  const M = new Float64Array(n * w)
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) M[i * w + j] = A[i * n + j]!; M[i * w + n + i] = 1 }
  for (let c = 0; c < n; c++) {
    let best = c, bv = Math.abs(M[c * w + c]!)
    for (let r = c + 1; r < n; r++) { const v = Math.abs(M[r * w + c]!); if (v > bv) { bv = v; best = r } }
    if (bv < 1e-300) return null
    if (best !== c) for (let j = 0; j < w; j++) { const t = M[c * w + j]!; M[c * w + j] = M[best * w + j]!; M[best * w + j] = t }
    const piv = 1 / M[c * w + c]!
    for (let j = 0; j < w; j++) M[c * w + j]! *= piv
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r * w + c]!
      if (f === 0) continue
      for (let j = 0; j < w; j++) M[r * w + j]! -= f * M[c * w + j]!
    }
  }
  const out = new Float64Array(n * n)
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const v = M[i * w + n + j]!; if (!Number.isFinite(v)) return null; out[i * n + j] = v }
  return out
}
/** Eigen values and vectors of a symmetric n*n matrix (Jacobi). Vectors are the columns of `vec`. Sorted, smallest first. */
export function eigSym(Ain: Float64Array | number[], n: number): { val: number[]; vec: Float64Array } {
  const A = Float64Array.from(Ain)
  const V = new Float64Array(n * n)
  for (let i = 0; i < n; i++) V[i * n + i] = 1
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i * n + j]! * A[i * n + j]!
    if (off < 1e-22) break
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = A[p * n + q]!
      if (Math.abs(apq) < 1e-300) continue
      const th = (A[q * n + q]! - A[p * n + p]!) / (2 * apq)
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1))
      const c = 1 / Math.sqrt(t * t + 1), s = t * c
      for (let k = 0; k < n; k++) {
        const akp = A[k * n + p]!, akq = A[k * n + q]!
        A[k * n + p] = c * akp - s * akq; A[k * n + q] = s * akp + c * akq
      }
      for (let k = 0; k < n; k++) {
        const apk = A[p * n + k]!, aqk = A[q * n + k]!
        A[p * n + k] = c * apk - s * aqk; A[q * n + k] = s * apk + c * aqk
      }
      for (let k = 0; k < n; k++) {
        const vkp = V[k * n + p]!, vkq = V[k * n + q]!
        V[k * n + p] = c * vkp - s * vkq; V[k * n + q] = s * vkp + c * vkq
      }
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[a * n + a]! - A[b * n + b]!)
  const val = order.map(i => A[i * n + i]!)
  const vec = new Float64Array(n * n)
  order.forEach((src, dst) => { for (let k = 0; k < n; k++) vec[k * n + dst] = V[k * n + src]! })
  return { val, vec }
}
/** Unit vector x that makes |M x| smallest; M has `rows` rows of n numbers. */
export function nullVector(M: number[] | Float64Array, rows: number, n: number): Float64Array {
  const G = new Float64Array(n * n)
  for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) {
    const a = M[r * n + i]!
    if (a === 0) continue
    for (let j = i; j < n; j++) G[i * n + j]! += a * M[r * n + j]!
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) G[i * n + j] = G[j * n + i]!
  const { vec } = eigSym(G, n)
  const x = new Float64Array(n)
  for (let k = 0; k < n; k++) x[k] = vec[k * n]!
  return x
}

/** Nearest rotation to a 3x3 matrix (columns need not be orthonormal). */
export function nearestRotation(m: Mat3): Quat {
  // polar part through the eigen vectors of MtM: R = M (MtM)^-1/2
  const mt = [m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!]
  const mtm = mul3(mt, m)
  const { val, vec } = eigSym(mtm, 3)
  const inv = new Array<number>(9).fill(0)
  for (let k = 0; k < 3; k++) {
    const s = 1 / Math.sqrt(Math.max(val[k]!, 1e-18))
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) inv[i * 3 + j]! += s * vec[i * 3 + k]! * vec[j * 3 + k]!
  }
  let r = mul3(m, inv)
  if (det3(r) < 0) r = r.map(v => -v)
  return qFromMat(r)
}
export function mul3(a: Mat3, b: Mat3): Mat3 {
  const o = new Array<number>(9)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!
  return o
}
export const det3 = (m: Mat3): number =>
  m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!)

/** Homography h (9 numbers, row-major) with dst ~ h * src, from four or more pairs. */
export function homography(src: P2[], dst: P2[]): number[] | null {
  const n = src.length
  if (n < 4) return null
  // normalise both sides for conditioning
  const nrm = (pts: P2[]) => {
    let mx = 0, my = 0
    for (const p of pts) { mx += p[0]; my += p[1] }
    mx /= n; my /= n
    let d = 0
    for (const p of pts) d += Math.hypot(p[0] - mx, p[1] - my)
    const s = d > 0 ? Math.SQRT2 * n / d : 1
    return { s, mx, my }
  }
  const a = nrm(src), b = nrm(dst)
  const M: number[] = []
  for (let i = 0; i < n; i++) {
    const x = (src[i]![0] - a.mx) * a.s, y = (src[i]![1] - a.my) * a.s
    const u = (dst[i]![0] - b.mx) * b.s, v = (dst[i]![1] - b.my) * b.s
    M.push(-x, -y, -1, 0, 0, 0, u * x, u * y, u, 0, 0, 0, -x, -y, -1, v * x, v * y, v)
  }
  const h = nullVector(M, 2 * n, 9)
  // undo: H = Tb^-1 * Hn * Ta
  const Hn = Array.from(h)
  const Ta = [a.s, 0, -a.s * a.mx, 0, a.s, -a.s * a.my, 0, 0, 1]
  const Tbi = [1 / b.s, 0, b.mx, 0, 1 / b.s, b.my, 0, 0, 1]
  const H = mul3(Tbi, mul3(Hn, Ta))
  const k = H[8]!
  if (!Number.isFinite(k) || Math.abs(k) < 1e-300) return H
  return H.map(v => v / k)
}
export function applyH(h: number[], p: P2): P2 {
  const w = h[6]! * p[0] + h[7]! * p[1] + h[8]!
  return [(h[0]! * p[0] + h[1]! * p[1] + h[2]!) / w, (h[3]! * p[0] + h[4]! * p[1] + h[5]!) / w]
}

// ---- least squares on a manifold ----
export interface FitResult<S> { state: S; cost: number; residuals: Float64Array; /** J^T J at the end, dim*dim. */ normal: Float64Array; iterations: number }
/**
 * Levenberg-Marquardt. `step(state, delta)` applies a small change of `dim` numbers; `residuals(state)` is what should be zero.
 * The Jacobian is taken by differences around delta = 0, so rotations need no special care.
 * `huber` (same unit as the residuals) makes it deaf to wild values.
 */
export function fit<S>(start: S, dim: number, step: (s: S, d: Float64Array) => S, residuals: (s: S) => Float64Array | number[],
  opts: { iterations?: number; eps?: number; huber?: number; tol?: number } = {}): FitResult<S> {
  const eps = opts.eps ?? 1e-6, maxIt = opts.iterations ?? 30, hub = opts.huber ?? Infinity
  const weigh = (r: Float64Array) => { // returns weights and cost
    const w = new Float64Array(r.length)
    let c = 0
    for (let i = 0; i < r.length; i++) {
      const a = Math.abs(r[i]!)
      if (a <= hub) { w[i] = 1; c += a * a } else { w[i] = hub / a; c += hub * (2 * a - hub) }
    }
    return { w, c }
  }
  let s = start
  let r = Float64Array.from(residuals(s))
  let { w, c: cost } = weigh(r)
  let lambda = 1e-3
  const JTJ = new Float64Array(dim * dim), g = new Float64Array(dim)
  const d = new Float64Array(dim)
  let it = 0
  const build = () => {
    const m = r.length
    const J = new Float64Array(m * dim)
    for (let k = 0; k < dim; k++) {
      d.fill(0); d[k] = eps
      const rp = residuals(step(s, d))
      d[k] = -eps
      const rm = residuals(step(s, d))
      for (let i = 0; i < m; i++) J[i * dim + k] = (rp[i]! - rm[i]!) / (2 * eps)
    }
    JTJ.fill(0); g.fill(0)
    for (let i = 0; i < m; i++) {
      const wi = w[i]!, ri = r[i]!, row = i * dim
      for (let a = 0; a < dim; a++) {
        const ja = J[row + a]!
        if (ja === 0) continue
        g[a]! += wi * ja * ri
        for (let b = a; b < dim; b++) JTJ[a * dim + b]! += wi * ja * J[row + b]!
      }
    }
    for (let a = 0; a < dim; a++) for (let b = 0; b < a; b++) JTJ[a * dim + b] = JTJ[b * dim + a]!
  }
  build()
  for (; it < maxIt; it++) {
    let improved = false
    for (let tries = 0; tries < 8; tries++) {
      const A = Float64Array.from(JTJ)
      for (let a = 0; a < dim; a++) A[a * dim + a]! += lambda * (JTJ[a * dim + a]! + 1e-12)
      const dx = solve(A, g, dim)
      if (!dx) { lambda *= 10; continue }
      for (let a = 0; a < dim; a++) dx[a] = -dx[a]!
      const s2 = step(s, dx)
      const r2 = Float64Array.from(residuals(s2))
      const w2 = weigh(r2)
      if (Number.isFinite(w2.c) && w2.c < cost) {
        const gain = cost - w2.c
        s = s2; r = r2; w = w2.w; cost = w2.c
        lambda = Math.max(lambda / 5, 1e-12)
        improved = true
        build()
        if (gain < (opts.tol ?? 1e-12) * (1 + cost)) it = maxIt
        break
      }
      lambda *= 6
    }
    if (!improved) break
  }
  return { state: s, cost, residuals: r, normal: JTJ, iterations: it }
}

/** Best similarity (scale, turn, move) that takes points a to points b: b ~ scale * rot * a + pos (Umeyama). */
export function similarity(a: Vec3[], b: Vec3[], withScale = true): { pose: Pose; scale: number; rms: number } | null {
  const n = a.length
  if (n < 3 || b.length !== n) return null
  const ca: Vec3 = [0, 0, 0], cb: Vec3 = [0, 0, 0]
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) { ca[k]! += a[i]![k]! / n; cb[k]! += b[i]![k]! / n } }
  // cross covariance H = sum (b - cb)(a - ca)^T
  const H = new Array<number>(9).fill(0)
  let va = 0
  for (let i = 0; i < n; i++) {
    const pa = sub(a[i]!, ca), pb = sub(b[i]!, cb)
    va += dot(pa, pa)
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) H[r * 3 + c]! += pb[r]! * pa[c]!
  }
  if (va < 1e-18) return null
  // the points must not lie on one line
  const C = new Array<number>(9).fill(0)
  for (let i = 0; i < n; i++) { const pa = sub(a[i]!, ca); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c]! += pa[r]! * pa[c]! }
  const ev = eigSym(C, 3).val
  if (ev[1]! < 1e-6 * ev[2]!) return null
  const rot = nearestRotationFromCovariance(H)
  let sc = 1
  if (withScale) {
    let num = 0
    for (let i = 0; i < n; i++) num += dot(sub(b[i]!, cb), qrot(rot, sub(a[i]!, ca)))
    sc = num / va
  }
  const pos = sub(cb, scale(qrot(rot, ca), sc))
  let e = 0
  for (let i = 0; i < n; i++) { const p = add(scale(qrot(rot, a[i]!), sc), pos); e += dist(p, b[i]!) ** 2 }
  return { pose: { pos, rot }, scale: sc, rms: Math.sqrt(e / n) }
}
/** Rotation R that makes trace(R^T H) largest (Kabsch), also right when H has rank two. */
function nearestRotationFromCovariance(H: Mat3): Quat {
  // Horn's quaternion method: largest eigen vector of a 4x4 matrix. Robust for flat point sets.
  const Sxx = H[0]!, Sxy = H[1]!, Sxz = H[2]!, Syx = H[3]!, Syy = H[4]!, Syz = H[5]!, Szx = H[6]!, Szy = H[7]!, Szz = H[8]!
  // H here is sum b a^T, so the rotation takes a to b; Horn's N is built from sum a b^T = H^T
  const N = [
    Sxx + Syy + Szz, Szy - Syz, Sxz - Szx, Syx - Sxy,
    Szy - Syz, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz,
    Sxz - Szx, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy,
    Syx - Sxy, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz,
  ]
  const { vec } = eigSym(N, 4)
  const w = vec[0 * 4 + 3]!, x = vec[1 * 4 + 3]!, y = vec[2 * 4 + 3]!, z = vec[3 * 4 + 3]!
  return qunit([x, y, z, w])
}

/** Small seeded random numbers, so that tests repeat. */
export function rng(seed: number) {
  let a = seed >>> 0
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const gauss = () => { let u = 0; while (u < 1e-12) u = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next()) }
  return { next, gauss, range: (lo: number, hi: number) => lo + (hi - lo) * next(), int: (n: number) => Math.floor(next() * n) }
}
