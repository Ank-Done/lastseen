import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../model'
import { add, dist, qexp, qrot, rng, scale } from './math'
import { alignByAnchors, alignByPoints, applyAlignment, loadScan } from './scan'

const enc = (s: string) => new TextEncoder().encode(s)
const pts: Vec3[] = [[0, 0, 0], [1, 0, 0], [0, 2, 0], [0.5, 0.25, -3]]

describe('foreign scans', () => {
  it('reads OBJ, with and without colours', () => {
    const plainObj = loadScan(enc('# a scan\nv 0 0 0\nv 1 0 0\nvn 0 1 0\nv 0 2 0\nv 0.5 0.25 -3\nf 1 2 3\n'), 'obj')
    expect(plainObj.count).toBe(4)
    expect(Array.from(plainObj.positions.slice(9, 12))).toEqual([0.5, 0.25, -3])
    expect(plainObj.colours[0]).toBe(170)
    const col = loadScan(enc('v 0 0 0 1 0 0\nv 1 0 0 0 1 0\n'), 'obj')
    expect(Array.from(col.colours)).toEqual([255, 0, 0, 0, 255, 0])
  })
  it('reads PLY as text and as bytes', () => {
    const head = (fmt: string) => `ply\nformat ${fmt} 1.0\ncomment made by a test\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 0\nproperty list uchar int vertex_indices\nend_header\n`
    const ascii = loadScan(enc(head('ascii') + pts.map((p, i) => `${p.join(' ')} ${i * 10} 20 30`).join('\n') + '\n'), 'ply')
    expect(ascii.count).toBe(4)
    expect(Array.from(ascii.positions.slice(9, 12))).toEqual([0.5, 0.25, -3])
    expect(Array.from(ascii.colours.slice(9, 12))).toEqual([30, 20, 30])
    for (const le of [true, false]) {
      const h = enc(head(le ? 'binary_little_endian' : 'binary_big_endian'))
      const body = new DataView(new ArrayBuffer(4 * 15))
      pts.forEach((p, i) => { for (let k = 0; k < 3; k++) body.setFloat32(i * 15 + k * 4, p[k]!, le); body.setUint8(i * 15 + 12, i * 10); body.setUint8(i * 15 + 13, 20); body.setUint8(i * 15 + 14, 30) })
      const file = new Uint8Array(h.length + 60); file.set(h); file.set(new Uint8Array(body.buffer), h.length)
      const bin = loadScan(file, 'ply')
      expect(Array.from(bin.positions)).toEqual(Array.from(ascii.positions))
      expect(Array.from(bin.colours)).toEqual(Array.from(ascii.colours))
    }
    expect(() => loadScan(enc('hello'), 'ply')).toThrow()
  })
  it('reads GLB with the places of its nodes, and thins large scans', () => {
    const json = JSON.stringify({
      scene: 0, scenes: [{ nodes: [0] }],
      nodes: [{ translation: [10, 0, 0], children: [1] }, { mesh: 0, scale: [2, 2, 2] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }], buffers: [{ byteLength: 48 }],
    })
    const j = enc(json + ' '.repeat((4 - json.length % 4) % 4))
    const file = new Uint8Array(12 + 8 + j.length + 8 + 48), dv = new DataView(file.buffer)
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, file.length, true)
    dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); file.set(j, 20)
    const b = 20 + j.length
    dv.setUint32(b, 48, true); dv.setUint32(b + 4, 0x004e4942, true)
    pts.forEach((p, i) => { for (let k = 0; k < 3; k++) dv.setFloat32(b + 8 + i * 12 + k * 4, p[k]!, true) })
    const glb = loadScan(file, 'glb')
    expect(glb.count).toBe(4)
    expect(Array.from(glb.positions.slice(3, 6))).toEqual([12, 0, 0])
    expect(Array.from(glb.positions.slice(9, 12))).toEqual([11, 0.5, -6])
    expect(loadScan(file, 'glb', 2).count).toBe(2)
    expect(() => loadScan(enc('nope, not a glb file at all'), 'glb')).toThrow()
  })
  it('lines a scan up by points and by anchors', () => {
    const r = rng(9)
    const rot = qexp([0.2, 1.9, -0.1]), move: Vec3 = [4, 0.3, -2], size = 0.01            // a scan in centimetres
    const scanPts: Vec3[] = [], housePts: Vec3[] = []
    for (let i = 0; i < 5; i++) {
      const p: Vec3 = [r.range(0, 400), r.range(0, 250), r.range(0, 500)]
      scanPts.push(p)
      housePts.push(add(add(scale(qrot(rot, p), size), move), [r.gauss() * 0.01, r.gauss() * 0.01, r.gauss() * 0.01]))
    }
    const fit = alignByPoints(scanPts.map((s, i) => ({ scan: s, house: housePts[i]! })))!
    expect(fit.scale).toBeCloseTo(0.01, 3)
    expect(fit.error).toBeGreaterThan(0.01); expect(fit.error).toBeLessThan(0.08)
    const probe: Vec3 = [200, 100, 250]
    const cloud = applyAlignment({ count: 1, positions: Float32Array.from(probe), colours: new Uint8Array(3) }, fit)
    expect(dist(Array.from(cloud.positions) as Vec3, add(scale(qrot(rot, probe), size), move))).toBeLessThan(fit.error)
    expect(alignByPoints([{ scan: [0, 0, 0], house: [0, 0, 0] }, { scan: [1, 0, 0], house: [1, 0, 0] }])).toBeNull()
    const anchors = housePts.map((p, i) => ({ id: 'a' + i, name: '', size: 0.1, pose: { pos: p, rot: [0, 0, 0, 1] as [number, number, number, number] } }))
    const byA = alignByAnchors(scanPts.map((s, i) => ({ id: 'a' + i, at: s })).concat([{ id: 'unknown', at: [1, 2, 3] }]), anchors)!
    expect(byA.scale).toBeCloseTo(fit.scale, 9)
  })
})
