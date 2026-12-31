/// <reference types="node" />
// The table of the README: how far is the camera's place off, by distance, angle and size of the mark?
// Slow, so it runs only when asked: SEE_TABLE=1 npx vitest run src/see/table.test.ts
import { describe, expect, it } from 'vitest'
import type { Anchor, Lens } from '../model'
import { readCodes } from './codes'
import { apply, dist, invert, project, rng } from './math'
import { markCorners, poseFromMarks } from './pose'
import { lookAt, phoneLens, render, stick, type Scene } from './testing/render'
import { plain } from './testing/render'
import { markPose } from './testing/synth'
import { note, savePpm } from './testing/ppm'
import { writeFileSync } from 'node:fs'

const wanted = process.env.SEE_TABLE
const OUT = process.env.SEE_OUT

const KNOWN = ['LS1A:a', 'LS1A:b', 'LS1A:c', 'LS1A:hall', 'LS1A:kitchen', 'LS1T:keys', 'LS1T:wallet']

function oneShot(lens: Lens, size: number, d: number, ang: number, t: number, blur: number, save?: string) {
  const r = rng(size * 1000 + ang * 7 + d * 13 + t)
  const wall: Scene = { sky: [40, 40, 40], rects: [{ o: [-4, 3, 0], ex: [8, 0, 0], ey: [0, -3, 0], paint: plain([205, 200, 190], 5, [8, 3]) }] }
  const pose = markPose([0, 1.4, 0.001], [0, 0, 1])
  const anchor: Anchor = { id: 'a', name: 'a', size, pose }
  stick(wall, 'LS1A:a', pose, size)
  const yaw = (ang + r.range(-3, 3)) * Math.PI / 180
  const eye: [number, number, number] = [d * Math.sin(yaw), 1.4 + r.range(-0.1, 0.1) * d, d * Math.cos(yaw)]
  const cam = lookAt(eye, [r.range(-0.08, 0.08) * d, 1.4 + r.range(-0.05, 0.05) * d, 0], r.range(-0.06, 0.06))
  const { picture } = render(wall, cam, lens, { blur, noise: 2.5, jpeg: 75, light: 0.85, falloff: 0.2, seed: t })
  if (save) savePpm(save, picture)
  const blind = readCodes(picture), hits = readCodes(picture, { known: KNOWN })
  const wrong = hits.some(h => h.id !== 'a')
  const fix = hits.length && !wrong ? poseFromMarks(hits, lens, [anchor]) : undefined
  // how far outward from the mark's middle do the measured corners lie, on average? (the mark looks too large: it seems nearer)
  let outward = NaN, side = NaN
  if (hits[0]) {
    const inv = invert(cam), mid = project(lens, apply(inv, pose.pos))!
    outward = 0
    markCorners(size).forEach((c, i) => { const uv = project(lens, apply(inv, apply(pose, c)))!; const rx = uv[0] - mid[0], ry = uv[1] - mid[1]; outward += ((hits[0]!.corners[i]![0] - uv[0]) * rx + (hits[0]!.corners[i]![1] - uv[1]) * ry) / Math.hypot(rx, ry) / 4 })
    side = Math.hypot(hits[0].corners[1][0] - hits[0].corners[0][0], hits[0].corners[1][1] - hits[0].corners[0][1])
  }
  return { blind: blind.length > 0, matched: hits.length > 0, wrong, fix: fix && fix.ok ? fix : undefined, err: fix && fix.ok ? dist(fix.pose.pos, cam.pos) : NaN, outward, side, sharp: hits[0]?.sharp ?? NaN, range: dist(cam.pos, pose.pos) }
}

describe.runIf(wanted)('table of errors', () => {
  it('distance, angle and mark size against the error of the camera place', () => {
    const lens = phoneLens(1600, 1200)                    // a phone picture scaled to 1600 wide, 66 degrees wide
    const sizes = [0.05, 0.08, 0.12, 0.16], dists = [0.5, 1, 2, 3, 4, 6], angles = [0, 40, 65]
    const TRIES = 2
    const rows: string[] = []
    let all = 0, inside = 0, wrongs = 0
    for (const size of sizes) for (const ang of angles) {
      const cells: string[] = []
      for (const d of dists) {
        const errs: number[] = []
        let blind = 0, twofold = 0
        for (let t = 0; t < TRIES; t++) {
          const got = oneShot(lens, size, d, ang, t, 0.9, OUT && t === 0 && size === 0.12 && d === 3 && ang === 40 ? OUT + '/table-12cm-3m-40deg.ppm' : undefined)
          if (got.wrong) wrongs++
          if (got.blind) blind++
          if (!got.fix) continue
          errs.push(got.err); all++
          if (got.err <= got.fix.doubt) inside++
          if (got.fix.other) twofold++
        }
        errs.sort((a, b) => a - b)
        // number: error in cm (worst of the tries); k: only recognised among the known marks; ~: two readings possible
        cells.push(errs.length === 0 ? '-' : `${(errs[errs.length - 1]! * 100).toFixed(1)}${errs.length < TRIES ? ' (1 of 2)' : ''}${blind === 0 ? ' k' : ''}${twofold ? ' ~' : ''}`)
      }
      rows.push(`| ${(size * 100).toFixed(0)} cm | ${ang} | ${cells.join(' | ')} |`)
    }
    const text = ['| mark | angle (deg) | ' + dists.map(d => d + ' m').join(' | ') + ' |', '|---|---|' + dists.map(() => '---').join('|') + '|', ...rows,
      '', `inside the stated doubt: ${inside} of ${all} (${(inside / all * 100).toFixed(0)} %); taken for another mark: ${wrongs}`].join('\n')
    note('\n' + text)
    if (OUT) writeFileSync(OUT + '/table.md', text)
    expect(inside / all).toBeGreaterThan(0.85)
    expect(wrongs).toBe(0)
  }, 580000)

  it('a full phone picture (4032 px wide) reads the same mark from 2.5 times as far', () => {
    const lens = phoneLens(4032, 3024)
    const lines: string[] = []
    for (const [size, d, ang] of [[0.12, 5, 0], [0.12, 7.5, 40], [0.05, 2.5, 40]] as const) {
      const got = oneShot(lens, size, d, ang, 0, 1.3)
      lines.push(`${size * 100} cm at ${d} m, ${ang} deg: ${got.fix ? (got.err * 100).toFixed(1) + ' cm, doubt ' + (got.fix.doubt * 100).toFixed(1) + ' cm' + (got.blind ? '' : ' (known marks only)') : 'not read'}`)
    }
    note('4032 px: ' + lines.join('; '))
  }, 300000)
})

describe.runIf(process.env.SEE_MISSES)('the far marks, one by one', () => {
  it('where the true place falls outside the doubt', () => {
    const lens = phoneLens(1600, 1200)
    let n = 0, inside = 0
    for (const size of [0.12, 0.16]) for (const d of [3, 4]) for (const ang of [0, 40, 65]) for (let t = 10; t < 14; t++) {
      const g = oneShot(lens, size, d, ang, t, 0.9)
      if (!g.fix) continue
      n++
      const ok = g.err <= g.fix.doubt
      if (ok) inside++
      note(`${ok ? 'in ' : 'OUT'} ${size * 100} cm ${d} m ${ang} deg: ${g.side.toFixed(0)} px wide, off ${(g.err * 100).toFixed(1)} cm, doubt ${(g.fix.doubt * 100).toFixed(1)} cm, corners outward ${g.outward.toFixed(2)} px, sharp ${g.sharp.toFixed(2)}, fit ${g.fix.pixelError.toFixed(2)} px${g.fix.other ? ', two readings' : ''}${g.blind ? '' : ', known only'}`)
    }
    note(`far marks: inside ${inside} of ${n}`)
  }, 580000)
})
