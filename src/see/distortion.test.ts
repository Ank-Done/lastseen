// What does a lens that bends the picture cost, when nothing corrects it? Phones straighten their pictures
// themselves; what is left is small (k1 around 0.01 to 0.03). An action camera or a raw wide lens is 0.1 and more.
import { describe, expect, it } from 'vitest'
import type { Anchor, Pose, Vec3 } from '../model'
import type { CodeHit } from './codes'
import { apply, dist, rng, similarity } from './math'
import { poseFromMarks } from './pose'
import { solveAnchors, type WalkPhoto } from './solve'
import { bend, lookAt, phoneLens, render, room, stick } from './testing/render'
import { readCodes } from './codes'
import { markCorners } from './pose'
import { invert, project } from './math'
import { markPose, see } from './testing/synth'
import { note } from './testing/ppm'

const lens = phoneLens(1600, 1200)
const marks: { id: string; pose: Pose }[] = [
  { id: 'door', pose: markPose([1, 1.4, 0], [0, 0, 1]) }, { id: 'window', pose: markPose([3, 1.5, 0], [0, 0, 1]) },
  { id: 'sofa', pose: markPose([4, 1.3, 2], [-1, 0, 0]) }, { id: 'tv', pose: markPose([2.2, 1.4, 5], [0, 0, -1]) },
  { id: 'shelf', pose: markPose([0, 1.5, 3], [1, 0, 0]) }, { id: 'floor', pose: markPose([2, 0, 2.5], [0, 1, 0], [0, 0, -1]) },
]

describe('a lens that bends the picture', () => {
  it('costs this much', () => {
    const rows: string[] = []
    const worstAt: Record<string, number> = {}
    for (const mode of ['as given', 'measured from the walk'] as const) for (const k1 of [0, 0.02, 0.05, 0.1, -0.1]) {
      let after = ''
      // the camera from two marks, anywhere in the picture
      const r = rng(40)
      const anchors: Anchor[] = [{ id: 'a', name: 'a', size: 0.16, pose: markPose([0, 1.4, 0], [0, 0, 1]) }, { id: 'b', name: 'b', size: 0.16, pose: markPose([1.2, 1.1, 0], [0, 0, 1]) }]
      const errs: number[] = []
      let n = 0, inside = 0
      while (n < 300) {
        const d = r.range(1, 3.5), yaw = r.range(-0.9, 0.9)
        const cam = lookAt([0.6 + d * Math.sin(yaw), 1.5, d * Math.cos(yaw)], [0.6 + r.range(-0.5, 0.5), 1.25 + r.range(-0.4, 0.4), 0], r.range(-0.1, 0.1))
        const hits = anchors.map(a => see('anchor', a.id, a.pose!, a.size, cam, lens, r, 0.3, k1)).filter((h): h is CodeHit => !!h)
        if (hits.length < 2) continue
        const fix = poseFromMarks(hits, lens, anchors)
        if (!fix.ok) continue
        n++
        const e = dist(fix.pose.pos, cam.pos)
        errs.push(e)
        if (e <= fix.doubt) inside++
      }
      errs.sort((a, b) => a - b)
      // the map of a walk
      const r2 = rng(41)
      const photos: WalkPhoto[] = []
      const walls = marks.filter(m => m.id !== 'floor')
      const pairs: [Pose, Pose][] = walls.map((m, i) => [m.pose, walls[(i + 1) % walls.length]!.pose])
      for (const m of walls.slice(0, 3)) pairs.push([marks[5]!.pose, m.pose])
      let guard = 0
      while (photos.length < 32 && guard++ < 20000) {
        const [a, b] = pairs[photos.length % pairs.length]!
        const eye: Vec3 = [r2.range(0.5, 3.5), r2.range(1.35, 1.55), r2.range(0.6, 4.4)]
        const cam = lookAt(eye, [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2, (a.pos[2] + b.pos[2]) / 2], r2.range(-0.08, 0.08))
        const hits = marks.map(m => see('anchor', m.id, m.pose, 0.16, cam, lens, r2, 0.3, k1)).filter((h): h is CodeHit => !!h)
        if (![a, b].every(p => hits.some(h => marks.find(m => m.id === h.id)!.pose === p))) continue
        photos.push({ id: 'p' + photos.length, lens: mode === 'as given' ? lens : { lens, focalDoubt: 0.03, from: 'exif' as const }, hits })
      }
      const map = solveAnchors(photos, Object.fromEntries(marks.map(m => [m.id, 0.16])))
      const found = map.lenses[0]?.lens
      // the camera again, now with the lens the walk found
      if (found) {
        const r3 = rng(40)
        const e3: number[] = []
        let n3 = 0, in3 = 0
        while (n3 < 300) {
          const d = r3.range(1, 3.5), yaw = r3.range(-0.9, 0.9)
          const cam = lookAt([0.6 + d * Math.sin(yaw), 1.5, d * Math.cos(yaw)], [0.6 + r3.range(-0.5, 0.5), 1.25 + r3.range(-0.4, 0.4), 0], r3.range(-0.1, 0.1))
          const hits = anchors.map(a => see('anchor', a.id, a.pose!, a.size, cam, lens, r3, 0.3, k1)).filter((h): h is CodeHit => !!h)
          if (hits.length < 2) continue
          const fix = poseFromMarks(hits, found, anchors)
          if (!fix.ok) continue
          n3++
          const e = dist(fix.pose.pos, cam.pos)
          e3.push(e)
          if (e <= fix.doubt) in3++
        }
        e3.sort((a, b) => a - b)
        after = `; camera with that lens: median ${(e3[n3 >> 1]! * 100).toFixed(1)} cm, inside doubt ${(in3 / n3 * 100).toFixed(0)} %`
      }
      const got = marks.map(m => map.anchors.find(a => a.id === m.id)?.pose?.pos), want = marks.map(m => m.pose.pos)
      let worst = NaN, held = 0
      if (got.every(g => g)) {
        const s = similarity(got as Vec3[], want, false)!
        worst = 0
        marks.forEach((m, i) => {
          const e = dist(apply(s.pose, got[i]!), want[i]!)
          worst = Math.max(worst, e)
          if (e <= map.anchors.find(a => a.id === m.id)!.error! + 0.005) held++
        })
      }
      worstAt[mode + k1] = worst
      rows.push(`${mode}, k1 ${k1}${found ? ' (found ' + found.k1!.toFixed(3) + ', focal ' + ((found.lens.fx / lens.fx - 1) * 100).toFixed(1) + ' %)' : ''}: camera from two marks: median ${(errs[n >> 1]! * 100).toFixed(1)} cm, 9 of 10 below ${(errs[Math.floor(n * 0.9)]! * 100).toFixed(1)} cm, inside doubt ${(inside / n * 100).toFixed(0)} % | walk: worst anchor ${(worst * 100).toFixed(1)} cm, ${held} of 6 inside their error, ${map.thrownOut.length} photos thrown out${after}`)
    }
    note('lens bending:\n  ' + rows.join('\n  '))
    expect(worstAt['as given0']!).toBeLessThan(0.03)
    // measured from the walk, the bending of a phone's lens costs almost nothing
    expect(worstAt['measured from the walk0.02']!).toBeLessThan(0.03)
    expect(worstAt['measured from the walk0.05']!).toBeLessThan(0.03)
  })
})

describe('a bent picture, rendered', () => {
  it('has its marks where the bending puts them, and the camera is right once the bending is known', () => {
    const k1 = 0.05
    const big = phoneLens(2000, 1500)
    const scene = room({ width: 4, depth: 5, height: 2.5, seed: 3 })
    const two: Anchor[] = [{ id: 'a1', name: 'a1', size: 0.12, pose: markPose([0.9, 1.75, 0.002], [0, 0, 1]) }, { id: 'a2', name: 'a2', size: 0.12, pose: markPose([2.8, 0.95, 0.002], [0, 0, 1]) }]
    for (const a of two) stick(scene, 'LS1A:' + a.id, a.pose!, a.size)
    const cam = lookAt([2.0, 1.4, 1.9], [1.95, 1.3, 0], 0.03)
    const { picture } = render(scene, cam, big, { blur: 0.8, noise: 2, seed: 1, k1 })
    const hits = readCodes(picture)
    expect(hits.map(h => h.id).sort()).toEqual(['a1', 'a2'])
    let worst = 0, moved = 0
    for (const h of hits) {
      const a = two.find(x => x.id === h.id)!
      markCorners(a.size).forEach((c, i) => {
        const straight = project(big, apply(invert(cam), apply(a.pose!, c)))!
        const uv = bend(big, straight, k1)
        worst = Math.max(worst, Math.hypot(uv[0] - h.corners[i]![0], uv[1] - h.corners[i]![1]))
        moved = Math.max(moved, Math.hypot(uv[0] - straight[0], uv[1] - straight[1]))
      })
    }
    const blind = poseFromMarks(hits, big, two), knowing = poseFromMarks(hits, { lens: big, focalDoubt: 0.005, from: 'marks', k1, k1Doubt: 0.003 }, two)
    if (!blind.ok || !knowing.ok) throw new Error('no camera from the bent picture')
    note(`rendered with k1 ${k1}: corners moved by up to ${moved.toFixed(1)} px, read to ${worst.toFixed(2)} px; camera off ${(dist(blind.pose.pos, cam.pos) * 100).toFixed(1)} cm not corrected, ${(dist(knowing.pose.pos, cam.pos) * 100).toFixed(1)} cm corrected (doubt ${(knowing.doubt * 100).toFixed(1)} cm)`)
    expect(worst).toBeLessThan(0.35)
    expect(dist(knowing.pose.pos, cam.pos)).toBeLessThan(knowing.doubt)
    expect(dist(knowing.pose.pos, cam.pos)).toBeLessThan(dist(blind.pose.pos, cam.pos))
  })
})
