import { describe, expect, it } from 'vitest'
import type { Anchor, House, Vec3 } from '../model'
import type { CodeHit } from './codes'
import { dist, project, apply, invert, rng } from './math'
import { placeThing } from './place'
import { lookAt, phoneLens } from './testing/render'
import { markPose, see } from './testing/synth'
import { note } from './testing/ppm'

const lens = phoneLens(1600, 1200)
const anchors: Anchor[] = [
  { id: 'door', name: 'Door', size: 0.12, pose: markPose([1, 1.4, 0], [0, 0, 1]), error: 0.01 },
  { id: 'window', name: 'Window', size: 0.12, pose: markPose([3, 1.5, 0], [0, 0, 1]), error: 0.01 },
]
const house: House = {
  id: 'h', name: 'Home', anchors, scan: { keyframes: [] },
  rooms: [{ id: 'living', name: 'Living room', floor: [[0, 0], [4, 0], [4, 5], [0, 5]], level: 0, height: 2.5 }],
}

describe('placeThing', () => {
  it('places a labelled thing through the anchors, inside its doubt 9 times in 10', () => {
    const r = rng(8)
    let n = 0, inside = 0
    const errs: number[] = [], doubts: number[] = []
    while (n < 300) {
      const at: Vec3 = [r.range(1, 3), 0.75, r.range(0.4, 1.6)]                  // on a table, label facing up
      const label = markPose(at, [0, 1, 0], [r.range(-1, 1), 0, -1])
      const cam = lookAt([r.range(1, 3), r.range(1.4, 1.7), r.range(2.2, 3.4)], [2, 1.0, 0], r.range(-0.1, 0.1))
      const hits: CodeHit[] = []
      for (const a of anchors) { const h = see('anchor', a.id, a.pose!, a.size, cam, lens, r); if (h) hits.push(h) }
      const lh = see('thing', 'keys', label, 0.05, cam, lens, r)
      if (hits.length < 2 || !lh) continue
      hits.push(lh)
      const got = placeThing({ lens, hits }, house, { labelSizes: { keys: 0.05 } })
      if (!got.ok) continue
      n++
      const p = got.places[0]!
      expect(p.thingId).toBe('keys'); expect(p.place.how).toBe('label-and-anchor'); expect(p.place.roomId).toBe('living')
      const e = dist(p.place.at, at)
      errs.push(e); doubts.push(p.place.doubt)
      if (e <= p.place.doubt) inside++
    }
    errs.sort((a, b) => a - b); doubts.sort((a, b) => a - b)
    note(`label through anchors: inside ${(inside / n * 100).toFixed(1)} %, median error ${(errs[n >> 1]! * 100).toFixed(1)} cm, median doubt ${(doubts[n >> 1]! * 100).toFixed(1)} cm`)
    expect(inside / n).toBeGreaterThanOrEqual(0.9)
    expect(doubts[n >> 1]!).toBeLessThan(0.2)
  })

  it('places a tap on the floor, on a table top and at a given depth, with more doubt', () => {
    const r = rng(2)
    const cam = lookAt([2, 1.6, 3.2], [2, 0.9, 0])
    const hits: CodeHit[] = anchors.map(a => see('anchor', a.id, a.pose!, a.size, cam, lens, r)!)
    const tapAt = (p: Vec3) => project(lens, apply(invert(cam), p))!
    const onFloor: Vec3 = [1.5, 0, 1.2]
    const f = placeThing({ lens, hits }, house, { tap: tapAt(onFloor) })
    expect(f.ok).toBe(true)
    if (f.ok) { expect(dist(f.places[0]!.place.at, onFloor)).toBeLessThan(0.08); expect(f.places[0]!.place.how).toBe('marked-in-photo'); expect(f.places[0]!.place.doubt).toBeGreaterThan(0.3) }
    const onTable: Vec3 = [2.4, 0.75, 1.5]
    const t = placeThing({ lens, hits }, house, { tap: tapAt(onTable), surfaces: [{ y: 0.75, outline: [[1.8, 1], [3, 1], [3, 2], [1.8, 2]] }] })
    if (t.ok) expect(dist(t.places[0]!.place.at, onTable)).toBeLessThan(0.06); else throw new Error(t.why)
    const d = placeThing({ lens, hits }, house, { tap: tapAt(onTable), depth: -apply(invert(cam), onTable)[2], depthDoubt: 0.03 })
    if (d.ok) { expect(dist(d.places[0]!.place.at, onTable)).toBeLessThan(0.05); expect(d.places[0]!.place.doubt).toBeLessThan(0.25) } else throw new Error(d.why)
    // a tap at the wall lands on the wall
    const w = placeThing({ lens, hits }, house, { tap: tapAt([2.2, 1.9, 0]) })
    if (w.ok) expect(Math.abs(w.places[0]!.place.at[2])).toBeLessThan(0.05); else throw new Error(w.why)
  })

  it('says why it cannot', () => {
    expect(placeThing({ lens, hits: [] }, house, { tap: [10, 10] })).toEqual({ ok: false, why: 'camera-unknown' })
    const r = rng(2), cam = lookAt([2, 1.6, 3.2], [2, 0.9, 0])
    const hits = anchors.map(a => see('anchor', a.id, a.pose!, a.size, cam, lens, r)!)
    expect(placeThing({ lens, hits }, house, { labelSizes: {} })).toEqual({ ok: false, why: 'no-label' })
    const lh = see('thing', 'keys', markPose([2, 0.75, 1], [0, 1, 0], [0, 0, -1]), 0.05, cam, lens, r)!
    expect(placeThing({ lens, hits: [...hits, lh] }, house, { labelSizes: {} })).toEqual({ ok: false, why: 'label-size-unknown' })
  })
})

describe('floors that were measured', () => {
  it('uses the measured height of a floor upstairs, where the guess from the storey is wrong', async () => {
    const { floorOf, measureFloors, roomAt } = await import('./place')
    const up = { id: 'bed', name: 'Bedroom', floor: [[0, 0], [4, 0], [4, 5], [0, 5]] as [number, number][], level: 1, height: 2.4 }
    expect(floorOf(up)).toBeCloseTo(2.7, 9)                      // the guess: one storey of 2.4 m plus 0.3 m
    // the scan: a floor at 3.12 m (an old house with thick ceilings), a bed, walls
    const r = rng(6), pts: number[] = []
    for (let i = 0; i < 4000; i++) pts.push(r.range(0, 4), 3.12 + r.gauss() * 0.01, r.range(0, 5))
    for (let i = 0; i < 1200; i++) pts.push(r.range(1, 3), 3.62 + r.gauss() * 0.01, r.range(1, 3))
    for (let i = 0; i < 3000; i++) pts.push(r.next() < 0.5 ? 0.01 : 3.99, r.range(3.12, 5.5), r.range(0, 5))
    const cloud = { count: pts.length / 3, positions: Float32Array.from(pts), colours: new Uint8Array(pts.length) }
    const got = measureFloors([up, { ...up, id: 'empty', floor: [[10, 10], [12, 10], [12, 12], [10, 12]] }], cloud)
    expect(got.measured).toEqual(['bed'])
    const bed = got.rooms[0]!
    expect(bed.floorY!).toBeGreaterThan(3.1); expect(bed.floorY!).toBeLessThan(3.14)
    expect(got.rooms[1]!.floorY).toBeUndefined()
    expect(floorOf(bed)).toBe(bed.floorY)
    // a thing lying on that floor is in the bedroom; by the guess it would be in no room at all
    const upstairs: House = { ...house, rooms: [house.rooms[0]!, bed] }
    expect(roomAt(upstairs, [2, 3.15, 2])).toBe('bed')
    expect(roomAt({ ...house, rooms: [house.rooms[0]!, up] }, [2, 5.3, 2])).toBeUndefined()
    expect(roomAt(upstairs, [2, 5.3, 2])).toBe('bed')
    // a tap on the floor upstairs lands on the measured floor
    const cam = lookAt([2, 4.7, 3.5], [2, 3.2, 1.5])
    const at: Vec3 = [1.8, bed.floorY!, 1.6]
    const tap = project(lens, apply(invert(cam), at))!
    const t = placeThing({ lens, hits: [] }, upstairs, { tap, camera: { pose: cam, doubt: 0.02, turnDoubt: 0.005 } })
    if (!t.ok) throw new Error(t.why)
    expect(dist(t.places[0]!.place.at, at)).toBeLessThan(0.02)
    expect(t.places[0]!.place.roomId).toBe('bed')
  })
})
