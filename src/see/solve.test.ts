import { describe, expect, it } from 'vitest'
import type { Anchor, Pose, Vec3 } from '../model'
import type { CodeHit } from './codes'
import { dist, qrot, rng, similarity } from './math'
import { lensGuess } from './lens'
import { solveAnchors, type WalkPhoto } from './solve'
import { lookAt, phoneLens } from './testing/render'
import { markPose, see } from './testing/synth'
import { note } from './testing/ppm'

const lensDefault = phoneLens(1600, 1200)
const lens = lensDefault
const SIZE = 0.12
function house(withFloorMark: boolean): { id: string; pose: Pose }[] {
  const m: { id: string; pose: Pose }[] = [
    { id: 'door', pose: markPose([1, 1.4, 0], [0, 0, 1]) },
    { id: 'window', pose: markPose([3, 1.5, 0], [0, 0, 1]) },
    { id: 'sofa', pose: markPose([4, 1.3, 2], [-1, 0, 0]) },
    { id: 'tv', pose: markPose([2.2, 1.4, 5], [0, 0, -1]) },
    { id: 'shelf', pose: markPose([0, 1.5, 3], [1, 0, 0]) },
  ]
  if (withFloorMark) m.push({ id: 'floor', pose: markPose([2, 0, 2.5], [0, 1, 0], [0, 0, -1]) })
  return m
}
function walk(marks: { id: string; pose: Pose }[], seed: number, count: number, lens = lensDefault): { photos: WalkPhoto[] } {
  const r = rng(seed)
  const photos: WalkPhoto[] = []
  // as a person would: every mark together with its neighbour, round the room, and the floor mark with some of them
  const walls = marks.filter(m => m.id !== 'floor'), floor = marks.find(m => m.id === 'floor')
  const pairs: [Pose, Pose][] = walls.map((m, i) => [m.pose, walls[(i + 1) % walls.length]!.pose])
  if (floor) for (const m of walls.slice(0, 3)) pairs.push([floor.pose, m.pose])
  let guard = 0
  while (photos.length < count && guard++ < 20000) {
    const [a, b] = pairs[photos.length % pairs.length]!
    const eye: Vec3 = [r.range(0.5, 3.5), r.range(1.35, 1.55), r.range(0.6, 4.4)]
    const target: Vec3 = [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2, (a.pos[2] + b.pos[2]) / 2]
    const cam = lookAt(eye, target, r.range(-0.08, 0.08))
    const hits: CodeHit[] = []
    for (const m of marks) { const h = see('anchor', m.id, m.pose, SIZE, cam, lens, r, 0.3); if (h) hits.push(h) }
    const ids = marks.filter(m => m.pose === a || m.pose === b).map(m => m.id)
    if (!ids.every(id => hits.some(h => h.id === id))) continue
    photos.push({ id: 'p' + photos.length, lens, hits })
  }
  return { photos }
}
const sizes = (ids: string[]): Anchor[] => ids.map(id => ({ id, name: id === 'tv' ? 'Beside the TV' : id, size: SIZE }))

describe('solveAnchors', () => {
  it('places all marks of a walk in one frame with the floor at zero, and leaves a spoilt photo out', () => {
    const marks = house(true)
    const { photos } = walk(marks, 21, 32)
    // one photo in which a corner was measured wrongly (a shadow, a fold in the paper): 12 pixels off.
    // A mark that is merely shifted as a whole cannot be told from a camera a few centimetres further left.
    const bad = photos[7]!
    bad.hits[0] = { ...bad.hits[0]!, corners: bad.hits[0]!.corners.map((c, i) => i === 2 ? [c[0] + 12, c[1] - 9] : c) as CodeHit['corners'] }
    // one photo that sees a mark alone, never together with another
    const lone = markPose([9, 1.4, 9], [0, 0, 1])
    const h = see('anchor', 'attic', lone, SIZE, lookAt([9, 1.4, 10.5], [9, 1.4, 9]), lens, rng(1))!
    photos.push({ id: 'lonely', lens, hits: [h] })
    const map = solveAnchors(photos, [...sizes(marks.map(m => m.id)), { id: 'attic', name: 'Attic', size: SIZE }, { id: 'cellar', name: 'Cellar', size: SIZE }])
    note(map.message, '| pixel error', map.pixelError.toFixed(2), '| thrown out', JSON.stringify(map.thrownOut))
    const seenIn = marks.map(m => m.id + ':' + photos.filter(p => p.hits.some(h => h.id === m.id)).length).join(' ')
    note('photos per mark', seenIn)
    expect(map.anchors.length).toBe(6)
    expect(map.notConnected.sort()).toEqual(['attic', 'cellar'])
    expect(map.message).toContain('"Attic"'); expect(map.message).toContain('not connected')
    // same shape as the truth: line the two up (turn about and move only) and compare
    const got = marks.map(m => map.anchors.find(a => a.id === m.id)!.pose!.pos), want = marks.map(m => m.pose.pos)
    const s = similarity(got, want, false)!
    let worst = 0, inside = 0, heights = 0, upright = 1
    marks.forEach((m, i) => {
      const a = map.anchors.find(x => x.id === m.id)!
      const e = dist([s.pose.pos[0] + qrot(s.pose.rot, got[i]!)[0], s.pose.pos[1] + qrot(s.pose.rot, got[i]!)[1], s.pose.pos[2] + qrot(s.pose.rot, got[i]!)[2]], want[i]!)
      worst = Math.max(worst, e)
      if (e <= a.error! + 0.005) inside++
      heights = Math.max(heights, Math.abs(a.pose!.pos[1] - m.pose.pos[1]))        // heights above the floor are absolute
      // walls stay upright: the top of a wall mark points up
      if (m.id !== 'floor') upright = Math.min(upright, qrot(a.pose!.rot, [0, 1, 0])[1])
    })
    note(`worst anchor ${(worst * 100).toFixed(1)} cm, ${inside} of ${marks.length} inside their error; errors ${map.anchors.map(a => (a.error! * 100).toFixed(1)).join(' ')} cm`)
    expect(map.thrownOut.map(t => t.id)).toEqual([bad.id])
    expect(map.floor).toBe('mark-on-floor')
    note(`worst height ${(heights * 100).toFixed(1)} cm, least upright ${upright.toFixed(5)}`)
    expect(worst).toBeLessThan(0.03)
    expect(heights).toBeLessThan(0.03)
    expect(upright).toBeGreaterThan(0.999)
    expect(inside).toBeGreaterThanOrEqual(marks.length - 1)
    expect(dist(qrot(s.pose.rot, [0, 1, 0]), [0, 1, 0])).toBeLessThan(0.01)
    expect(map.cameras.length).toBe(31)
    expect(Math.max(...map.anchors.map(a => a.error!))).toBeLessThan(0.1)
  })

  it('guesses the floor from the height of the phone when no mark lies on it, and says so', () => {
    const marks = house(false)
    const { photos } = walk(marks, 5, 26)
    const map = solveAnchors(photos, Object.fromEntries(marks.map(m => [m.id, SIZE])))
    note(map.message)
    expect(map.notConnected).toEqual([])
    expect(map.floor).toBe('guessed-from-camera-height')
    expect(map.message).toContain('guess')
    for (const m of marks) expect(Math.abs(map.anchors.find(a => a.id === m.id)!.pose!.pos[1] - m.pose.pos[1])).toBeLessThan(0.15)
  })

  it('measures a guessed lens from the walk itself', () => {
    const marks = house(true)
    const wide = phoneLens(1600, 1200, 76)                          // a wider lens than the guess assumes
    const { photos } = walk(marks, 9, 32, wide)
    const guess = lensGuess(1600, 1200)
    const map = solveAnchors(photos.map(p => ({ ...p, lens: guess })), Object.fromEntries(marks.map(m => [m.id, SIZE])))
    const got = marks.map(m => map.anchors.find(a => a.id === m.id)!.pose!.pos), want = marks.map(m => m.pose.pos)
    const s = similarity(got, want, false)!
    const f = map.lenses[0]?.lens
    note(`guessed lens ${(guess.lens.fx / wide.fx * 100 - 100).toFixed(0)} % off; measured from the walk: ${f ? (f.lens.fx / wide.fx * 100 - 100).toFixed(1) + ' % off, doubt ' + (f.focalDoubt * 100).toFixed(1) + ' %' : 'not possible'}; map off by ${(s.rms * 100).toFixed(1)} cm (rms), errors ${map.anchors.map(a => (a.error! * 100).toFixed(1)).join(' ')} cm`)
    expect(f).toBeDefined()
    expect(Math.abs(f!.lens.fx / wide.fx - 1)).toBeLessThan(0.03)
    expect(s.rms).toBeLessThan(0.05)
    expect(map.message).toContain('lens was measured')
  })

  it('says what to do when no photo shows two marks', () => {
    const m = house(false)[0]!
    const h = see('anchor', m.id, m.pose, SIZE, lookAt([1, 1.4, 2], m.pose.pos), lens, rng(1))!
    const map = solveAnchors([{ id: 'p', lens, hits: [h] }], { [m.id]: SIZE })
    expect(map.anchors).toEqual([])
    expect(map.message).toContain('two')
  })
})
