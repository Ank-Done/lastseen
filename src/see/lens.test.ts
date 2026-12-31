import { describe, expect, it } from 'vitest'
import type { CodeHit } from './codes'
import { calibrateLens, lensFromExif, lensGuess } from './lens'
import { rng } from './math'
import { lookAt, phoneLens } from './testing/render'
import { markPose, see } from './testing/synth'
import { note } from './testing/ppm'

/** A JPEG head with an EXIF block that holds the given tags of the Exif IFD (all SHORT or RATIONAL). */
function jpegWithExif(tags: { tag: number; short?: number; rational?: [number, number] }[]): Uint8Array {
  const tiff: number[] = []
  const u16 = (v: number) => tiff.push(v & 255, v >> 8), u32 = (v: number) => tiff.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255)
  tiff.push(0x49, 0x49); u16(42); u32(8)
  u16(1); u16(0x8769); u16(4); u32(1); u32(26); u32(0)                 // IFD0: pointer to the Exif IFD at 26
  u16(tags.length)
  const dataAt = 26 + 2 + tags.length * 12 + 4
  const extra: number[] = []
  for (const t of tags) {
    u16(t.tag)
    if (t.rational) { u16(5); u32(1); u32(dataAt + extra.length); for (const v of t.rational) extra.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255) }
    else { u16(3); u32(1); u16(t.short!); u16(0) }
  }
  u32(0); tiff.push(...extra)
  const len = 2 + 6 + tiff.length
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, 0xff, 0xd9])
}

describe('the lens', () => {
  it('reads the focal length from EXIF, also for a picture that was scaled down', () => {
    const file = jpegWithExif([{ tag: 0xa405, short: 26 }, { tag: 0x920a, rational: [570, 100] }])
    const big = lensFromExif(file, 4032, 3024)!, small = lensFromExif(file.buffer as ArrayBuffer, 1600, 1200)!
    expect(big.from).toBe('exif')
    expect(big.lens.fx).toBeCloseTo(Math.hypot(4032, 3024) * 26 / 43.27, 6)
    expect(small.lens.fx / big.lens.fx).toBeCloseTo(1600 / 4032, 6)
    expect(big.focalDoubt).toBeLessThan(0.05)
    expect(big.lens.cx).toBe(2016)
    // from the true focal length and the density of the sensor
    const other = lensFromExif(jpegWithExif([{ tag: 0x920a, rational: [570, 100] }, { tag: 0xa20e, rational: [7200, 1] }, { tag: 0xa210, short: 3 }, { tag: 0xa002, short: 4032 }]), 2016, 1512)!
    expect(other.lens.fx).toBeCloseTo(5.7 * 7200 / 10 / 2, 6)
  })
  it('says nothing when the file says nothing', () => {
    expect(lensFromExif(new Uint8Array([1, 2, 3]), 100, 100)).toBeNull()
    expect(lensFromExif(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), 100, 100)).toBeNull()
    expect(lensFromExif(jpegWithExif([{ tag: 0x9999, short: 1 }]), 100, 100)).toBeNull()
    const g = lensGuess(1600, 1200)
    expect(g.from).toBe('guess'); expect(g.focalDoubt).toBeGreaterThan(0.1)
  })
  it('finds the focal length from slanted views of the marks, and its doubt is honest', () => {
    let n = 0, inside2 = 0
    const rel: number[] = []
    for (let trial = 0; trial < 40; trial++) {
      const r = rng(100 + trial)
      const truth = phoneLens(1600, 1200, r.range(55, 80))
      const views: { width: number; height: number; hits: CodeHit[] }[] = []
      while (views.length < 4) {
        const yaw = r.range(0.5, 1.1) * (r.next() < 0.5 ? -1 : 1), d = r.range(0.4, 0.8)
        const cam = lookAt([d * Math.sin(yaw), 1.4 + r.range(-0.25, 0.25), d * Math.cos(yaw)], [r.range(-0.1, 0.1), 1.4, 0], r.range(-0.3, 0.3))
        const h = see('anchor', 'a', markPose([0, 1.4, 0], [0, 0, 1]), 0.12, cam, truth, r, 0.3)
        if (h) views.push({ width: 1600, height: 1200, hits: [h] })
      }
      const got = calibrateLens(views)
      if (!got) continue
      n++
      const e = Math.abs(got.lens.fx / truth.fx - 1)
      rel.push(e)
      if (e <= 2 * got.focalDoubt) inside2++
      expect(got.from).toBe('marks')
    }
    rel.sort((a, b) => a - b)
    note(`calibration from 4 slanted views: answered ${n} of 40, median error ${(rel[n >> 1]! * 100).toFixed(1)} %, inside two sigma ${inside2} of ${n}`)
    expect(n).toBeGreaterThan(30)
    expect(rel[n >> 1]!).toBeLessThan(0.03)
    expect(inside2 / n).toBeGreaterThanOrEqual(0.9)
  })
  it('refuses to calibrate from marks seen head-on or from too few', () => {
    const r = rng(4), truth = phoneLens(1600, 1200)
    const views = [0, 1, 2, 3].map(i => ({ width: 1600, height: 1200, hits: [see('anchor', 'a', markPose([0, 1.4, 0], [0, 0, 1]), 0.12, lookAt([0.01 * i, 1.4, 0.7], [0, 1.4, 0]), truth, r, 0.3)!] }))
    expect(calibrateLens(views)).toBeNull()
    expect(calibrateLens(views.slice(0, 1))).toBeNull()
    expect(calibrateLens([])).toBeNull()
  })
})
