import { describe, expect, it } from 'vitest'
import type { Pose } from '../model'
import type { CodeHit } from './codes'
import { depthToCloud, fuseClouds, runDepthModel, scaleDepth, type DepthMap } from './depth'
import { apply, invert, rng } from './math'
import { placeThing } from './place'
import { lookAt, phoneLens, render, room } from './testing/render'
import { markPose, see } from './testing/synth'
import { note } from './testing/ppm'

const W = 320, H = 240
const lens = phoneLens(W, H)
const scene = room({ width: 4, depth: 5, height: 2.5, seed: 3 })
// one mark lies on the table, one hangs on the far wall
const marks: { id: string; pose: Pose }[] = [{ id: 'near', pose: markPose([2.0, 0.742, 2.75], [0, 1, 0], [0, 0, -1]) }, { id: 'far', pose: markPose([2.9, 1.5, 0.002], [0, 0, 1]) }]
const sizes = { near: 0.12, far: 0.12 }
/** What a depth model would give for this view: inverse depth in its own unit, with an offset. */
function shot(cam: Pose, seed: number) {
  const { picture, depth } = render(scene, cam, lens, { seed, rays: 1 })
  const r = rng(seed)
  const model: DepthMap = { width: W, height: H, kind: 'inverse', data: Float32Array.from(depth, z => z > 0 ? (1 / z - 0.03) / 0.004 * (1 + r.gauss() * 0.01) : 0) }
  const hits: CodeHit[] = []
  for (const m of marks) { const h = see('anchor', m.id, m.pose, 0.12, cam, lens, r, 0.15); if (h) hits.push(h) }
  return { picture, depth, model, hits }
}

describe('depth to a cloud', () => {
  const camA = lookAt([2.6, 1.5, 4.2], [1.8, 0.6, 1.0]), camB = lookAt([1.6, 1.5, 4.3], [2.2, 0.7, 1.0])
  it('gets its unit from two marks at different distances', () => {
    const a = shot(camA, 1)
    expect(a.hits.length).toBe(2)
    const s = scaleDepth(a.model, a.hits, lens, sizes)!
    expect(s.from).toBe('two-depths')
    let worst = 0, n = 0
    for (let i = 0; i < W * H; i += 37) { if (a.depth[i]! > 0 && s.z[i]! > 0) { worst = Math.max(worst, Math.abs(s.z[i]! / a.depth[i]! - 1)); n++ } }
    note(`depth with unit from two marks: worst relative error ${(worst * 100).toFixed(1)} % over ${n} pixels, stated doubt ${(s.doubt * 100).toFixed(0)} %`)
    expect(worst).toBeLessThan(0.12)
    // one mark only: still a unit, but more doubt
    const one = scaleDepth(a.model, a.hits.slice(0, 1), lens, sizes)!
    expect(one.from).toBe('one-depth'); expect(one.doubt).toBeGreaterThanOrEqual(0.15)
    expect(scaleDepth(a.model, [], lens, sizes)).toBeNull()
    expect(scaleDepth(a.model, a.hits, lens, {})).toBeNull()
  })
  it('makes points that lie on the room, fuses two views and thins them', () => {
    const a = shot(camA, 1), b = shot(camB, 2)
    const ca = depthToCloud(a.picture, scaleDepth(a.model, a.hits, lens, sizes)!, lens, camA, 2)
    const cb = depthToCloud(b.picture, scaleDepth(b.model, b.hits, lens, sizes)!, lens, camB, 2)
    expect(ca.count).toBeGreaterThan(3000)
    let outside = 0, floor = 0
    for (let i = 0; i < ca.count; i++) {
      const x = ca.positions[i * 3]!, y = ca.positions[i * 3 + 1]!, z = ca.positions[i * 3 + 2]!
      if (x < -0.15 || x > 4.15 || y < -0.15 || y > 2.65 || z < -0.15 || z > 5.15) outside++
      if (Math.abs(y) < 0.06) floor++
    }
    note(`cloud of one view: ${ca.count} points, ${outside} outside the room, ${floor} on the floor`)
    expect(outside / ca.count).toBeLessThan(0.02)
    expect(floor).toBeGreaterThan(100)
    const both = fuseClouds([ca, cb], 0.05)
    expect(both.count).toBeLessThan(ca.count + cb.count)
    const twice = fuseClouds([ca, cb], 0.05, 2)
    expect(twice.count).toBeGreaterThan(200); expect(twice.count).toBeLessThan(both.count)
    expect(fuseClouds([ca], 0.2).count).toBeLessThan(ca.count / 3)
    // a tap finds its depth in the cloud
    const target = a.depth[150 * W + 100]!
    const anchors = marks.map(m => ({ id: m.id, name: m.id, size: 0.12, pose: m.pose }))
    const house = { id: 'h', name: 'h', rooms: [], anchors, scan: { keyframes: [] } }
    const got = placeThing({ lens, hits: [] }, house, { tap: [100.5, 150.5], cloud: both, camera: { pose: camA, doubt: 0.02, turnDoubt: 0.01 } })
    if (!got.ok) throw new Error(got.why)
    const zGot = -apply(invert(camA), got.places[0]!.place.at)[2]
    expect(Math.abs(zGot - target)).toBeLessThan(0.15)
  })
  it('feeds a depth model with a picture of the size it wants', async () => {
    const a = shot(camA, 1)
    let seen: [number, number, number] = [0, 0, 0]
    const map = await runDepthModel(a.picture, {
      kind: 'inverse', size: 252,
      run: async (input, w, h) => { seen = [input.length, w, h]; return { data: new Float32Array(w * h).fill(1), width: w, height: h } },
    })
    expect(seen).toEqual([3 * 252 * 196, 252, 196])
    expect(map.width).toBe(252); expect(map.kind).toBe('inverse')
    await expect(runDepthModel(a.picture, { kind: 'inverse', run: async () => ({ data: new Float32Array(3), width: 2, height: 2 }) })).rejects.toThrow()
  })
})
