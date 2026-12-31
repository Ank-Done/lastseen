/// <reference types="node" />
// The test with a real phone: docs/real-photo-test.md says what to print, photograph and measure.
// Run it with   node src/see/testing/real-photo.mjs <folder with the photos>
// which turns the photos into PPM files and then runs this file with SEE_REAL=<folder>.
//   SEE_REAL_PAGE=<file.svg>  writes the page to print.
//   SEE_REAL_FAKE=<folder>    renders the ten photos instead of taking them (to test this script).
import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Anchor, Pose } from '../model'
import { makeCode, readCodes, type CodeHit } from './codes'
import { lensFromExif, lensGuess } from './lens'
import { dist, qFromAxes } from './math'
import { poseFromMarks, squarePose, type SureLens } from './pose'
import { solveAnchors } from './solve'
import { lookAt, phoneLens, render, room, stick } from './testing/render'
import { loadPpm, savePpm } from './testing/ppm'

/** The two marks of the page: 7 cm each, their middles 10 cm apart. */
export const PAGE = { size: 0.07, apart: 0.10, ids: ['test-a', 'test-b'] as const }
/** The ten photos in the order of the document: distance from the wall and step to the right, in cm. */
export const SHOTS: { d: number; s: number; wide?: boolean }[] = [
  { d: 50, s: 0 }, { d: 100, s: 0 }, { d: 150, s: 0 }, { d: 200, s: 0 }, { d: 300, s: 0 },
  { d: 150, s: 0, wide: true }, { d: 100, s: 100 }, { d: 200, s: 100 }, { d: 200, s: 200 }, { d: 300, s: 100 },
]
const texts = PAGE.ids.map(id => 'LS1A:' + id)
// the page as a house: its middle is the origin, x to the right as you face it, y up, z out of the wall
const flat = qFromAxes([1, 0, 0], [0, 1, 0])
const anchors: Anchor[] = PAGE.ids.map((id, i) => ({ id, name: id, size: PAGE.size, pose: { pos: [(i - 0.5) * PAGE.apart, 0, 0], rot: flat } as Pose }))

describe.runIf(process.env.SEE_REAL_PAGE)('the page to print', () => {
  it('is written', () => {
    const inner = PAGE.ids.map((id, i) => {
      const c = makeCode('anchor', id, PAGE.size, i ? 'test B' : 'test A')
      const body = c.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
      // the frame's middle sits half the picture's width from its left edge, and margin + size / 2 from its top
      const margin = (c.widthMm - PAGE.size * 1000) / 2
      return `<g transform="translate(${105 + (i - 0.5) * PAGE.apart * 1000 - c.widthMm / 2} ${60 - margin})">${body}</g>`
    }).join('')
    let ruler = '<line x1="55" y1="200" x2="155" y2="200" stroke="#000" stroke-width="0.3"/>'
    for (let i = 0; i <= 10; i++) ruler += `<line x1="${55 + i * 10}" y1="200" x2="${55 + i * 10}" y2="${i % 5 ? 203.5 : 206}" stroke="#000" stroke-width="0.3"/>`
    const t = (y: number, size: number, s: string, weight = 400) => `<text x="105" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="${weight}" text-anchor="middle">${s}</text>`
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><rect width="210" height="297" fill="#fff"/>` +
      t(30, 7, 'Lastseen: test with a real phone', 700) + t(40, 4, 'Print at 100 % ("actual size"), not "fit to page". Tape the whole page flat on a wall.') +
      inner + ruler + t(214, 4, 'This line is exactly 10 cm. Each black frame is exactly 7 cm wide.') +
      t(222, 4, 'Measure both with a ruler and write the numbers down if they differ.') + `</svg>`
    writeFileSync(process.env.SEE_REAL_PAGE!, svg)
    expect(svg.length).toBeGreaterThan(2000)
  })
})

describe.runIf(process.env.SEE_REAL_FAKE)('ten rendered photos, to test the script', () => {
  it('are written', () => {
    const out = process.env.SEE_REAL_FAKE! + '/ppm'
    mkdirSync(out, { recursive: true })
    const scene = room({ width: 6, depth: 5, height: 2.5, seed: 5 })
    for (const a of anchors) stick(scene, 'LS1A:' + a.id, { pos: [2.5 + a.pose!.pos[0], 1.4, 0.002], rot: flat }, a.size)
    SHOTS.forEach((sh, i) => {
      const lens = sh.wide ? phoneLens(4000, 3000) : phoneLens(3000, 4000, 51.6)      // upright: the same lens turned
      const cam = lookAt([2.5 + sh.s / 100, 1.4 + 0.05, sh.d / 100], [2.5 + 0.03, 1.4, 0], 0.02)
      const { picture } = render(scene, cam, lens, { rays: 2, blur: 1.0, noise: 2, seed: i, k1: 0.02 })
      savePpm(`${out}/${String(i + 1).padStart(2, '0')}.ppm`, picture)
    })
  }, 580000)
})

describe.runIf(process.env.SEE_REAL)('photos of the page against the tape', () => {
  it('makes the table of errors', () => {
    const dir = process.env.SEE_REAL!
    const frame = Number(process.env.SEE_REAL_FRAME_MM ?? 70) / 1000, apart = Number(process.env.SEE_REAL_APART_MM ?? 100) / 1000
    const marks = anchors.map((a, i) => ({ ...a, size: frame, pose: { pos: [(i - 0.5) * apart, 0, 0], rot: flat } as Pose }))
    const sizes = Object.fromEntries(marks.map(a => [a.id, frame]))
    const files = readdirSync(dir + '/ppm').filter(f => f.endsWith('.ppm')).sort()
    // which photo is which: a name like d200s100 says it; otherwise the order of the document
    const named = files.every(f => /d\d+/i.test(f))
    if (!named && files.length !== SHOTS.length) throw new Error(`There are ${files.length} photos. Without names like d150.jpg or d200s100.jpg there must be exactly ${SHOTS.length}, in the order of docs/real-photo-test.md.`)
    const rows: { file: string; d: number; s: number; lens: SureLens; exif: boolean; hits: CodeHit[]; wide: number; w: number; h: number }[] = []
    files.forEach((f, i) => {
      const picture = loadPpm(`${dir}/ppm/${f}`)
      const m = /d(\d+)(?:s(-?\d+))?/i.exec(f)
      const truth = named ? { d: Number(m![1]), s: Number(m![2] ?? 0) } : SHOTS[i]!
      const base = f.replace(/\.ppm$/, '')
      const jpg = ['.jpg', '.jpeg', '.JPG', '.JPEG'].map(e => `${dir}/${base}${e}`).find(p => existsSync(p))
      const fromExif = jpg ? lensFromExif(readFileSync(jpg), picture.width, picture.height) : null
      const hits = readCodes(picture, { known: texts }).filter(h => texts.includes(h.text))
      const wide = hits.length ? Math.max(...hits.map(h => dist([h.corners[0][0], h.corners[0][1], 0], [h.corners[1][0], h.corners[1][1], 0]))) : 0
      rows.push({ file: base, d: truth.d / 100, s: truth.s / 100, lens: fromExif ?? lensGuess(picture.width, picture.height), exif: !!fromExif, hits, wide, w: picture.width, h: picture.height })
    })
    // the lens and the distance between the marks, from the photos alone (same picture shape only)
    const shape = (r: { w: number; h: number }) => `${r.w}x${r.h}`
    const most = [...new Set(rows.map(shape))].sort((a, b) => rows.filter(r => shape(r) === b).length - rows.filter(r => shape(r) === a).length)[0]
    const walk = rows.filter(r => shape(r) === most && r.hits.length === 2)
    const map = walk.length >= 6 ? solveAnchors(walk.map(r => ({ id: r.file, lens: r.lens, hits: r.hits })), sizes) : null
    const found = map?.lenses[0]?.lens
    const lines: string[] = ['| photo | tape: from wall, to the right | marks read | mark width | found: from wall, to the right | off | doubt | inside | off with the measured lens | doubt | inside |', '|---|---|---|---|---|---|---|---|---|---|---|']
    let n = 0, inside = 0, n2 = 0, inside2 = 0
    const offs: number[] = [], offs2: number[] = []
    for (const r of rows) {
      const tape = `${(r.d * 100).toFixed(0)} cm, ${(r.s * 100).toFixed(0)} cm`
      if (!r.hits.length) { lines.push(`| ${r.file} | ${tape} | 0 | | | | | | | | |`); continue }
      const cell = (lens: SureLens): [string, number, number, boolean] | null => {
        const fix = poseFromMarks(r.hits, lens, marks)
        if (!fix.ok) return null
        // the tape gives no height, so only the two measured directions count
        const off = Math.hypot(fix.pose.pos[2] - r.d, fix.pose.pos[0] - r.s)
        return [`${(fix.pose.pos[2] * 100).toFixed(1)} cm, ${(fix.pose.pos[0] * 100).toFixed(1)} cm`, off, fix.doubt, off <= fix.doubt]
      }
      const a = cell(r.lens), b = found && shape(r) === most ? cell(found) : null
      if (a) { n++; offs.push(a[1]); if (a[3]) inside++ }
      if (b) { n2++; offs2.push(b[1]); if (b[3]) inside2++ }
      const show = (c: [string, number, number, boolean] | null) => c ? `${(c[1] * 100).toFixed(1)} cm | ${(c[2] * 100).toFixed(1)} cm | ${c[3] ? 'yes' : 'NO'}` : ' | | '
      lines.push(`| ${r.file} | ${tape} | ${r.hits.length}${r.hits.some(h => h.matched) ? ' (known only)' : ''} | ${r.wide.toFixed(0)} px | ${a ? a[0] : 'no fix'} | ${show(a)} | ${show(b)} |`)
    }
    const med = (v: number[]) => v.length ? (v.slice().sort((x, y) => x - y)[v.length >> 1]! * 100).toFixed(1) + ' cm' : 'none'
    const one = rows.find(r => shape(r) === most)!
    const f0 = one.lens.lens.fx
    const spacing = map && map.anchors.length === 2 ? dist(map.anchors[0]!.pose!.pos, map.anchors[1]!.pose!.pos) : null
    // each mark alone, in the nearest photo that shows both: the distance between them needs no lens fit over photos
    const near = rows.filter(r => r.hits.length === 2).sort((p, q) => p.d - q.d)[0]
    let direct: number | null = null
    if (near) {
      const p = near.hits.map(h => squarePose(h.corners, found && shape(near) === most ? found.lens : near.lens.lens, frame)?.pose.pos)
      if (p[0] && p[1]) direct = dist(p[0], p[1])
    }
    const text = [
      `Photos: ${rows.length}, of them ${rows.filter(r => r.hits.length === 2).length} with both marks read. Picture ${most}. Black frame taken as ${(frame * 1000).toFixed(1)} mm, middles ${(apart * 1000).toFixed(1)} mm apart.`,
      `Lens ${one.exif ? 'from the photo file' : 'GUESSED (the file says nothing: was it sent through a chat app?)'}: ${f0.toFixed(0)} px, said to be good to ${(one.lens.focalDoubt * 100).toFixed(0)} %.`,
      found ? `Lens measured from these photos: ${found.lens.fx.toFixed(0)} px (${((found.lens.fx / f0 - 1) * 100).toFixed(1)} % from the first), good to ${(found.focalDoubt * 100).toFixed(1)} %; bending k1 ${found.k1!.toFixed(3)} +- ${found.k1Doubt!.toFixed(3)}.` : 'Lens could not be measured from these photos (needs six with both marks).',
      map ? `Fit of all photos together: ${map.pixelError.toFixed(2)} px. Left out: ${map.thrownOut.map(t => t.id).join(', ') || 'none'}.` : '',
      spacing !== null ? `Distance between the marks from all photos: ${(spacing * 1000).toFixed(1)} mm (printed: ${(apart * 1000).toFixed(1)}).` : '',
      direct !== null ? `Distance between the marks in the nearest photo: ${(direct * 1000).toFixed(1)} mm.` : '',
      `With the first lens: inside doubt ${inside} of ${n}, median off ${med(offs)}. With the measured lens: inside ${inside2} of ${n2}, median off ${med(offs2)}.`,
      'The tape and the hand are good to about 2 cm: smaller errors cannot be told from none.',
      '', ...lines, '',
    ].filter((l, i, all) => l !== '' || i >= all.length - lines.length - 2).join('\n')
    writeFileSync(dir + '/errors.md', text)
    console.log('\n' + text)
    expect(rows.filter(r => r.hits.length).length).toBeGreaterThan(0)
  }, 580000)
})
