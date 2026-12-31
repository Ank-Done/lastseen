import { describe, expect, it } from 'vitest'
import type { Anchor } from '../model'
import { dist, rng } from './math'
import { poseFromMarks, squarePose } from './pose'
import { lookAt, phoneLens } from './testing/render'
import { markPose, see } from './testing/synth'
import { note } from './testing/ppm'

const lens = phoneLens(1600, 1200)

describe('poseFromMarks, without pictures', () => {
  it('holds the true place inside doubt about 9 times in 10: one mark', () => {
    const r = rng(11)
    let n = 0, inside = 0, twofold = 0, far = 0
    const ratios: number[] = []
    while (n < 600) {
      const size = r.range(0.08, 0.16)
      const anchor: Anchor = { id: 'a', name: 'a', size, pose: markPose([0, 1.4, 0], [0, 0, 1]) }
      const d = r.range(0.6, 3.5), yaw = r.range(-1.1, 1.1), pitch = r.range(-0.4, 0.4)
      const eye: [number, number, number] = [d * Math.sin(yaw) * Math.cos(pitch), 1.4 + d * Math.sin(pitch), d * Math.cos(yaw) * Math.cos(pitch)]
      const cam = lookAt(eye, [r.range(-0.3, 0.3), 1.4 + r.range(-0.2, 0.2), 0], r.range(-0.2, 0.2))
      const hit = see('anchor', 'a', anchor.pose!, size, cam, lens, r, 0.3)
      if (!hit) continue
      const fix = poseFromMarks([hit], lens, [anchor])
      if (!fix.ok) { if (fix.why !== 'too-small') throw new Error(fix.why); continue }
      n++
      const e = dist(fix.pose.pos, cam.pos)
      if (e <= fix.doubt) inside++
      if (fix.other) twofold++
      if (e > 0.5) far++
      ratios.push(fix.doubt / d)
    }
    ratios.sort((a, b) => a - b)
    note(`one mark: inside ${(inside / n * 100).toFixed(1)} %, two-fold flagged ${(twofold / n * 100).toFixed(1)} %, off by more than 0.5 m ${far}, median doubt/distance ${(ratios[n >> 1]! * 100).toFixed(1)} %`)
    expect(inside / n).toBeGreaterThanOrEqual(0.9)
    expect(inside / n).toBeLessThan(0.995)             // not by claiming the whole house
    expect(ratios[n >> 1]!).toBeLessThan(0.08)
  })

  it('holds with two marks, with doubtful anchors and a doubtful lens', () => {
    const r = rng(12)
    let n = 0, inside = 0
    const errs: number[] = []
    while (n < 500) {
      // the anchors are not exactly where the map says, and the lens is not exactly what EXIF said
      const trueA = markPose([r.gauss() * 0.01, 1.4 + r.gauss() * 0.01, r.gauss() * 0.01], [0, 0, 1])
      const trueB = markPose([1.2 + r.gauss() * 0.01, 1.1 + r.gauss() * 0.01, r.gauss() * 0.01], [0, 0, 1])
      const anchors: Anchor[] = [
        { id: 'a', name: 'a', size: 0.12, pose: markPose([0, 1.4, 0], [0, 0, 1]), error: 0.01 * Math.sqrt(3) * 1.65 },
        { id: 'b', name: 'b', size: 0.12, pose: markPose([1.2, 1.1, 0], [0, 0, 1]), error: 0.01 * Math.sqrt(3) * 1.65 },
      ]
      const k = 1 + r.gauss() * 0.04
      const real = { ...lens, fx: lens.fx * k, fy: lens.fy * k }
      const d = r.range(1, 3.5), yaw = r.range(-0.9, 0.9)
      const cam = lookAt([0.6 + d * Math.sin(yaw), 1.5, d * Math.cos(yaw)], [0.6, 1.25, 0], r.range(-0.1, 0.1))
      const ha = see('anchor', 'a', trueA, 0.12, cam, real, r), hb = see('anchor', 'b', trueB, 0.12, cam, real, r)
      if (!ha || !hb) continue
      const fix = poseFromMarks([ha, hb], { lens, focalDoubt: 0.04, from: 'exif' }, anchors)
      if (!fix.ok) continue
      n++
      const e = dist(fix.pose.pos, cam.pos)
      errs.push(e)
      if (e <= fix.doubt) inside++
    }
    errs.sort((a, b) => a - b)
    note(`two marks, doubtful lens and anchors: inside ${(inside / n * 100).toFixed(1)} %, median error ${(errs[n >> 1]! * 100).toFixed(1)} cm`)
    expect(inside / n).toBeGreaterThanOrEqual(0.9)
  })

  it('names both readings of a small mark seen head-on, and says no without a known anchor', () => {
    const r = rng(3)
    const anchor: Anchor = { id: 'a', name: 'a', size: 0.05, pose: markPose([0, 1.4, 0], [0, 0, 1]) }
    let both = 0, n = 0
    for (let i = 0; i < 60; i++) {
      const cam = lookAt([r.range(-0.3, 0.3), 1.4 + r.range(-0.2, 0.2), 3], [0, 1.4, 0])
      const hit = see('anchor', 'a', anchor.pose!, 0.05, cam, lens, r, 0.3)
      if (!hit) continue
      const sq = squarePose(hit.corners, lens, 0.05)
      n++
      if (sq?.other) both++
      expect(poseFromMarks([hit], lens, [{ id: 'zzz', name: 'z', size: 0.1, pose: anchor.pose }]).ok).toBe(false)
      expect(poseFromMarks([hit], lens, [{ id: 'a', name: 'a', size: 0.05 }]).ok).toBe(false)
    }
    note(`small mark head-on at 3 m: two readings in ${both} of ${n}`)
    expect(both).toBeGreaterThan(n * 0.5)
  })
})
