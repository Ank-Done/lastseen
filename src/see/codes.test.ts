/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { makeCode, readCodes } from './codes'
import { markCorners, poseFromMarks, squarePose } from './pose'
import { lookAt, phoneLens, plain, render, room, stick } from './testing/render'
import { apply, dist, invert, project, qFromAxes } from './math'
import type { Anchor, Pose, Vec3 } from '../model'
import { mkdirSync } from 'node:fs'
import { note, savePpm } from './testing/ppm'

const OUT = process.env.SEE_OUT

describe('marks', () => {
  it('makes an SVG true to size', () => {
    const c = makeCode('anchor', 'hall', 0.12, 'Hall <door>')
    expect(c.text).toBe('LS1A:hall')
    expect(c.svg).toContain('mm"')
    expect(c.svg).toContain('Hall &lt;door&gt;')
    expect(c.widthMm).toBeGreaterThan(120)
    expect(() => makeCode('thing', 'bad id', 0.05)).toThrow()
  })

  it('reads several marks in one rendered picture and finds the camera', () => {
    const scene = room({ width: 4, depth: 5, height: 2.5, seed: 3 })
    // wall z = 0 faces +z: mark x to the right seen from inside (+x), y up
    const wallPose = (x: number, y: number): Pose => ({ pos: [x, y, 0.02], rot: qFromAxes([1, 0, 0], [0, 1, 0]) })
    const anchors: Anchor[] = [
      { id: 'a1', name: 'a1', size: 0.12, pose: wallPose(1.2, 1.4) },
      { id: 'a2', name: 'a2', size: 0.12, pose: wallPose(2.6, 1.5) },
    ]
    for (const a of anchors) stick(scene, 'LS1A:' + a.id, a.pose!, a.size)
    const thingPose: Pose = { pos: [2.0, 1.0, 0.02], rot: qFromAxes([0.94, 0.34, 0], [-0.34, 0.94, 0]) }
    stick(scene, 'LS1T:keys', thingPose, 0.05)
    const lens = phoneLens(2400, 1800)                               // a phone picture at a little over half its size
    const cam = lookAt([2.2, 1.5, 1.5], [1.9, 1.3, 0], 0.05)
    const { picture } = render(scene, cam, lens, { blur: 0.8, noise: 2, seed: 1 })
    if (OUT) { mkdirSync(OUT, { recursive: true }); savePpm(OUT + '/codes.ppm', picture) }
    const hits = readCodes(picture)
    expect(hits.map(h => h.text).sort()).toEqual(['LS1A:a1', 'LS1A:a2', 'LS1T:keys'])
    // corners against the truth
    let worst = 0
    for (const a of anchors) {
      const h = hits.find(x => x.id === a.id)!
      markCorners(a.size).forEach((c, i) => { const uv = project(lens, apply(invert(cam), apply(a.pose!, c)))!; worst = Math.max(worst, Math.hypot(uv[0] - h.corners[i]![0], uv[1] - h.corners[i]![1])) })
    }
    note(`corners of two 12 cm marks at 1.6 m in a 2400 px picture: worst ${worst.toFixed(2)} px off`)
    expect(worst).toBeLessThan(0.4)
    const fix = poseFromMarks(hits, lens, anchors)
    expect(fix.ok).toBe(true)
    if (!fix.ok) return
    note(`camera from two marks: ${(dist(fix.pose.pos, cam.pos) * 1000).toFixed(1)} mm off, doubt ${(fix.doubt * 1000).toFixed(1)} mm`)
    expect(dist(fix.pose.pos, cam.pos)).toBeLessThan(0.03)
    expect(dist(fix.pose.pos, cam.pos)).toBeLessThan(fix.doubt)
    expect(fix.other).toBeUndefined()
    // the thing label, through the camera
    const t = hits.find(h => h.kind === 'thing')!
    const sq = squarePose(t.corners, lens, 0.05)!
    expect(dist(apply(fix.pose, sq.pose.pos), thingPose.pos)).toBeLessThan(0.04)
    }, 120000)

  it('reads small, slanted marks in a dim, noisy, compressed picture, also upside down', () => {
    const scene = room({ width: 4, depth: 5, height: 2.5, seed: 9 })
    const marks: { text: string; pose: Pose; size: number }[] = [
      { text: 'LS1A:hall-door', pose: { pos: [1.4, 1.5, 0.02], rot: qFromAxes([1, 0, 0], [0, 1, 0]) }, size: 0.12 },
      { text: 'LS1A:a-rather-long-name-for-a-mark_2', pose: { pos: [1.9, 1.3, 0.02], rot: qFromAxes([-1, 0, 0], [0, -1, 0]) }, size: 0.16 },   // hung upside down
      { text: 'LS1T:wallet', pose: { pos: [2.3, 1.15, 0.02], rot: qFromAxes([0.8, 0.6, 0], [-0.6, 0.8, 0]) }, size: 0.07 },
    ]
    for (const m of marks) stick(scene, m.text, m.pose, m.size)
    const lens = phoneLens(1600, 1200)
    const cam = lookAt([2.5, 1.6, 1.1], [1.8, 1.3, 0], -0.1)                 // from the side: the left mark is seen at 45 degrees
    const { picture } = render(scene, cam, lens, { blur: 0.9, noise: 4, jpeg: 60, light: 0.4, falloff: 0.3, seed: 5 })
    if (OUT) savePpm(OUT + '/codes-hard.ppm', picture)
    const hits = readCodes(picture)
    expect(hits.map(h => h.text).sort()).toEqual(marks.map(m => m.text).sort())
    let worst = 0
    for (const m of marks) {
      const h = hits.find(x => x.text === m.text)!
      markCorners(m.size).forEach((c, i) => { const uv = project(lens, apply(invert(cam), apply(m.pose, c)))!; worst = Math.max(worst, Math.hypot(uv[0] - h.corners[i]![0], uv[1] - h.corners[i]![1])) })
    }
    note(`dim, noisy, JPEG-like, slanted: 3 of 3 read, worst corner ${worst.toFixed(2)} px off, stated sharpness ${hits.map(h => h.sharp.toFixed(2)).join(' ')} px`)
    expect(worst).toBeLessThan(1.2)
    // a picture without marks gives nothing
    expect(readCodes(render(room({ width: 4, depth: 5, height: 2.5, seed: 9 }), cam, phoneLens(640, 480), { rays: 1 }).picture)).toEqual([])
  }, 120000)

  it('recognises a known mark from too far to read it, and never takes it for another', () => {
    const lens = phoneLens(1600, 1200)
    const wall = { sky: [40, 40, 40] as [number, number, number], rects: [{ o: [-4, 3, 0] as Vec3, ex: [8, 0, 0] as Vec3, ey: [0, -3, 0] as Vec3, paint: plain([205, 200, 190], 5, [8, 3]) }] }
    const pose: Pose = { pos: [0, 1.4, 0.001], rot: qFromAxes([1, 0, 0], [0, 1, 0]) }
    stick(wall, 'LS1A:a1', pose, 0.12)
    const cam = lookAt([1.9, 1.5, 2.3], [0.1, 1.4, 0], 0.03)                  // 3 m away, 40 degrees to the side
    const { picture } = render(wall, cam, lens, { blur: 0.9, noise: 2.5, jpeg: 75, light: 0.85, seed: 2 })
    expect(readCodes(picture)).toEqual([])                                      // 1.6 pixels per module: not readable
    const others = ['LS1A:a2', 'LS1A:a3', 'LS1A:b1', 'LS1T:keys', 'LS1A:kitchen-window']
    expect(readCodes(picture, { known: others })).toEqual([])                   // it is none of these
    const hits = readCodes(picture, { known: [...others, 'LS1A:a1'] })
    expect(hits.map(h => [h.text, h.matched])).toEqual([['LS1A:a1', true]])
    const fix = poseFromMarks(hits, lens, [{ id: 'a1', name: '', size: 0.12, pose }])
    if (!fix.ok) throw new Error(fix.why)
    const side = Math.hypot(hits[0]!.corners[1][0] - hits[0]!.corners[0][0], hits[0]!.corners[1][1] - hits[0]!.corners[0][1])
    note(`known mark of 12 cm at 3 m, 40 degrees, ${side.toFixed(0)} px wide: camera ${(dist(fix.pose.pos, cam.pos) * 100).toFixed(1)} cm off, doubt ${(fix.doubt * 100).toFixed(1)} cm`)
    expect(dist(fix.pose.pos, cam.pos)).toBeLessThan(fix.doubt)
  }, 120000)
})