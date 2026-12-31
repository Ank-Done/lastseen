import { describe, expect, it } from 'vitest'
import { apply, compose, dist, fit, homography, applyH, inverse, invert, qexp, qFromAxes, qrot, rng, similarity, scale, add, type P2 } from './math'
import type { Pose, Vec3 } from '../model'

describe('math', () => {
  it('poses compose and invert', () => {
    const a: Pose = { pos: [1, 2, 3], rot: qexp([0.3, -0.2, 0.5]) }, b: Pose = { pos: [-2, 0.5, 1], rot: qexp([-0.7, 0.1, 0.2]) }
    const p: Vec3 = [0.3, 0.7, -1.1]
    expect(dist(apply(compose(a, b), p), apply(a, apply(b, p)))).toBeLessThan(1e-12)
    expect(dist(apply(invert(a), apply(a, p)), p)).toBeLessThan(1e-12)
    const q = qFromAxes([0, 0, -1], [0, 1, 0])
    expect(dist(qrot(q, [1, 0, 0]), [0, 0, -1])).toBeLessThan(1e-12)
    expect(dist(qrot(q, [0, 0, 1]), [1, 0, 0])).toBeLessThan(1e-12)
  })
  it('finds a similarity (turn, move, size)', () => {
    const r = rng(5)
    const truth: Pose = { pos: [3, -1, 2], rot: qexp([0.9, -1.4, 0.4]) }
    const a: Vec3[] = [], b: Vec3[] = []
    for (let i = 0; i < 12; i++) { const p: Vec3 = [r.range(-2, 2), r.range(-1, 1), r.range(-3, 3)]; a.push(p); b.push(add(scale(qrot(truth.rot, p), 2.5), truth.pos)) }
    const s = similarity(a, b, true)!
    expect(s.scale).toBeCloseTo(2.5, 9)
    expect(s.rms).toBeLessThan(1e-9)
    for (let i = 0; i < 12; i++) expect(dist(add(scale(qrot(s.pose.rot, a[i]!), s.scale), s.pose.pos), b[i]!)).toBeLessThan(1e-9)
    expect(similarity([[0, 0, 0], [1, 0, 0], [2, 0, 0]], [[0, 0, 0], [1, 0, 0], [2, 0, 0]])).toBeNull()
  })
  it('homography, inverse and least squares', () => {
    const src: P2[] = [[0, 0], [1, 0], [1, 1], [0, 1]], dst: P2[] = [[10, 20], [110, 25], [120, 140], [5, 120]]
    const h = homography(src, dst)!
    for (let i = 0; i < 4; i++) { const p = applyH(h, src[i]!); expect(Math.hypot(p[0] - dst[i]![0], p[1] - dst[i]![1])).toBeLessThan(1e-8) }
    const A = [4, 1, 2, 1, 3, 0, 2, 0, 5], inv = inverse(A, 3)!
    let id = 0
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0; for (let k = 0; k < 3; k++) s += A[i * 3 + k]! * inv[k * 3 + j]!; id += Math.abs(s - (i === j ? 1 : 0)) }
    expect(id).toBeLessThan(1e-12)
    expect(inverse([1, 2, 2, 4], 2)).toBeNull()
    const f = fit([0, 0], 2, (s, d) => [s[0]! + d[0]!, s[1]! + d[1]!], s => [s[0]! * s[0]! - 2, s[0]! * s[1]! - 3, s[1]! - 2.1])
    expect(f.state[0]).toBeGreaterThan(1.3); expect(f.state[0]).toBeLessThan(1.5)
  })
})
