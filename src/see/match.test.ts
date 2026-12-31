import { describe, expect, it } from 'vitest'
import type { Pose, Vec3 } from '../model'
import { dist, rng } from './math'
import { buildMatchIndex, matchPicture } from './match'
import { lookAt, phoneLens, render, room } from './testing/render'
import { note } from './testing/ppm'

// Pictures at the size the matching works on, so that rendering stays quick.
const lens = phoneLens(640, 480)
const home = room({ width: 4, depth: 5, height: 2.5, seed: 3 })
const elsewhere = room({ width: 4.6, depth: 4.2, height: 2.6, seed: 77 })

describe('matchPicture', () => {
  it('finds where a picture without marks was taken, or says that it does not know', () => {
    const r = rng(31)
    // the scan: a walk through the room, looking at the walls, neighbours a step apart
    const frames: { id: string; pose: Pose }[] = []
    const stops: [Vec3, Vec3][] = [
      [[1.6, 1.5, 3.4], [1.2, 1.2, 0]], [[2.0, 1.5, 3.3], [1.9, 1.2, 0]], [[2.5, 1.5, 3.4], [2.6, 1.2, 0]], [[2.9, 1.5, 3.2], [3.2, 1.2, 0]],
      [[1.2, 1.5, 2.9], [4, 1.2, 1.2]], [[1.3, 1.5, 3.3], [4, 1.2, 2.0]], [[1.2, 1.5, 3.8], [4, 1.2, 2.8]],
      [[2.9, 1.5, 2.0], [0, 1.2, 2.2]], [[2.8, 1.5, 2.5], [0, 1.2, 3.0]], [[2.9, 1.5, 3.0], [0, 1.2, 3.8]],
    ]
    stops.forEach(([eye, at], i) => frames.push({ id: 'k' + i, pose: lookAt(eye, at) }))
    const t0 = Date.now()
    const index = buildMatchIndex(frames.map((f, i) => ({ id: f.id, pose: f.pose, lens, picture: render(home, f.pose, lens, { seed: i, rays: 2, blur: 0.5, noise: 1.5 }).picture })))
    const points = index.points.length / 3
    note(`index: ${points} points from ${frames.length} keyframes in ${Date.now() - t0} ms`)
    expect(points).toBeGreaterThan(150)

    let right = 0, wrong = 0, silent = 0, inside = 0
    const errs: number[] = []
    const N = 14
    for (let q = 0; q < N; q++) {
      const [eye, at] = stops[q % stops.length]!
      const e2: Vec3 = [eye[0] + r.range(-0.3, 0.3), eye[1] + r.range(-0.12, 0.12), eye[2] + r.range(-0.3, 0.3)]
      const a2: Vec3 = [at[0] + r.range(-0.3, 0.3), at[1] + r.range(-0.2, 0.2), at[2] + r.range(-0.3, 0.3)]
      const cam = lookAt(e2, a2, r.range(-0.1, 0.1))
      const picture = render(home, cam, lens, { seed: 100 + q, rays: 2, blur: 0.7, noise: 2.5, light: r.range(0.7, 1.1), jpeg: 70 }).picture
      const got = matchPicture({ picture, lens }, index)
      if (!got.known) { silent++; continue }
      const e = dist(got.pose.pos, cam.pos)
      errs.push(e)
      if (e < 0.3) right++; else wrong++
      if (e <= got.doubt) inside++
    }
    // pictures of another house: every answer but "I do not know" is wrong
    let strangerSilent = 0
    const M = 8
    for (let q = 0; q < M; q++) {
      const cam = lookAt([r.range(1.2, 3.2), 1.5, r.range(1.5, 3)], [r.range(0, 4.6), 1.2, r.next() < 0.5 ? 0 : 4.2])
      const got = matchPicture({ picture: render(elsewhere, cam, lens, { seed: 200 + q, rays: 2, blur: 0.6, noise: 2 }).picture, lens }, index)
      if (!got.known) strangerSilent++
    }
    errs.sort((a, b) => a - b)
    note(`same room: right ${right}, wrong ${wrong}, silent ${silent} of ${N}; inside doubt ${inside} of ${right + wrong}; median error ${errs.length ? (errs[errs.length >> 1]! * 100).toFixed(1) : '-'} cm | other room: silent ${strangerSilent} of ${M}`)
    expect(wrong).toBe(0)
    expect(strangerSilent).toBe(M)
    expect(right).toBeGreaterThanOrEqual(N / 2)
    expect(inside).toBeGreaterThanOrEqual(Math.floor(0.85 * (right + wrong)))
    // an empty index, or a picture of nothing, gives silence
    expect(matchPicture({ picture: { width: 640, height: 480, data: new Uint8ClampedArray(640 * 480 * 4).fill(128) }, lens }, index).known).toBe(false)
  }, 240000)
})
