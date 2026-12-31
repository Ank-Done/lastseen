// A scan made elsewhere (GLB, PLY, OBJ): its points, and how to line it up with the house.
import type { Anchor, Pose, Vec3 } from '../model'
import type { Cloud } from './depth'
import { add, qrot, qunit, scale, similarity } from './math'

/** house = scale * rot * p + pos. `error`: metres, how far a point of the scan may be off after lining up (9 of 10). */
export interface Alignment { pose: Pose; scale: number; error: number }

/** The points (corners of the mesh) of a scan file, with colours where the file has them. At most `maxPoints`, evenly thinned. */
export function loadScan(file: ArrayBuffer | Uint8Array, kind: 'glb' | 'ply' | 'obj', maxPoints = 400000): Cloud {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(file)
  const raw = kind === 'ply' ? readPly(bytes) : kind === 'obj' ? readObj(bytes) : readGlb(bytes)
  const n = raw.pos.length / 3
  const stride = Math.max(1, Math.ceil(n / maxPoints))
  const count = Math.ceil(n / stride)
  const positions = new Float32Array(count * 3), colours = new Uint8Array(count * 3)
  for (let j = 0, i = 0; i < n; i += stride, j++) {
    for (let k = 0; k < 3; k++) { positions[j * 3 + k] = raw.pos[i * 3 + k]!; colours[j * 3 + k] = raw.col.length ? raw.col[i * 3 + k]! : 170 }
  }
  return { count, positions, colours }
}

interface Raw { pos: number[]; col: number[] }
const text = (b: Uint8Array) => new TextDecoder().decode(b)

function readObj(b: Uint8Array): Raw {
  const pos: number[] = [], col: number[] = []
  let coloured = true
  for (const line of text(b).split('\n')) {
    if (line.charCodeAt(0) !== 118 || line.charCodeAt(1) !== 32) continue      // "v "
    const p = line.trim().split(/\s+/)
    const x = Number(p[1]), y = Number(p[2]), z = Number(p[3])
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    pos.push(x, y, z)
    if (p.length >= 7) col.push(Number(p[4]) * 255, Number(p[5]) * 255, Number(p[6]) * 255); else { coloured = false; col.push(170, 170, 170) }
  }
  return { pos, col: coloured ? col : [] }
}

const PLY_SIZE: Record<string, number> = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 }
function readPly(b: Uint8Array): Raw {
  // the header is text and ends with "end_header\n"
  let end = -1
  const mark = [101, 110, 100, 95, 104, 101, 97, 100, 101, 114]
  for (let i = 0; i + mark.length < Math.min(b.length, 65536); i++) { let ok = true; for (let k = 0; k < mark.length; k++) if (b[i + k] !== mark[k]) { ok = false; break } if (ok) { end = i + mark.length; break } }
  if (end < 0) throw new Error('PLY: no header')
  while (end < b.length && b[end] !== 10) end++
  end++
  const head = text(b.subarray(0, end)).split(/\r?\n/)
  if (head[0]?.trim() !== 'ply') throw new Error('PLY: not a PLY file')
  let format = 'ascii', count = 0, inVertex = false, before = false
  const props: { name: string; type: string }[] = []
  for (const l of head) {
    const p = l.trim().split(/\s+/)
    if (p[0] === 'format') format = p[1]!
    else if (p[0] === 'element') { if (p[1] === 'vertex') { count = Number(p[2]); inVertex = true } else { if (!count) before = true; inVertex = false } }
    else if (p[0] === 'property' && inVertex) { if (p[1] === 'list') throw new Error('PLY: lists inside vertices are not supported'); props.push({ name: p[2]!, type: p[1]! }) }
  }
  if (before) throw new Error('PLY: the vertices must come first in the file')
  const ix = props.findIndex(p => p.name === 'x'), iy = props.findIndex(p => p.name === 'y'), iz = props.findIndex(p => p.name === 'z')
  if (ix < 0 || iy < 0 || iz < 0) throw new Error('PLY: no x, y, z')
  const ir = props.findIndex(p => p.name === 'red' || p.name === 'r'), ig = props.findIndex(p => p.name === 'green' || p.name === 'g'), ib = props.findIndex(p => p.name === 'blue' || p.name === 'b')
  const hasCol = ir >= 0 && ig >= 0 && ib >= 0
  const pos: number[] = [], col: number[] = []
  const colScale = hasCol && /float|double/.test(props[ir]!.type) ? 255 : 1
  if (format === 'ascii') {
    const lines = text(b.subarray(end)).split('\n')
    for (let i = 0; i < count && i < lines.length; i++) {
      const p = lines[i]!.trim().split(/\s+/).map(Number)
      pos.push(p[ix]!, p[iy]!, p[iz]!)
      if (hasCol) col.push(p[ir]! * colScale, p[ig]! * colScale, p[ib]! * colScale)
    }
  } else {
    const le = format === 'binary_little_endian'
    const offs: number[] = []
    let row = 0
    for (const p of props) { offs.push(row); const s = PLY_SIZE[p.type]; if (!s) throw new Error('PLY: unknown type ' + p.type); row += s }
    const dv = new DataView(b.buffer, b.byteOffset + end, b.byteLength - end)
    const get = (base: number, i: number): number => {
      const o = base + offs[i]!, t = props[i]!.type
      switch (PLY_SIZE[t]) {
        case 1: return /^u/.test(t) ? dv.getUint8(o) : dv.getInt8(o)
        case 2: return /^u/.test(t) ? dv.getUint16(o, le) : dv.getInt16(o, le)
        case 8: return dv.getFloat64(o, le)
        default: return /float/.test(t) ? dv.getFloat32(o, le) : /^u/.test(t) ? dv.getUint32(o, le) : dv.getInt32(o, le)
      }
    }
    const n = Math.min(count, Math.floor(dv.byteLength / row))
    for (let i = 0; i < n; i++) {
      const base = i * row
      pos.push(get(base, ix), get(base, iy), get(base, iz))
      if (hasCol) col.push(get(base, ir) * colScale, get(base, ig) * colScale, get(base, ib) * colScale)
    }
  }
  return { pos, col }
}

interface GltfNode { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
interface Gltf {
  scenes?: { nodes?: number[] }[]; scene?: number; nodes?: GltfNode[]
  meshes?: { primitives: { attributes: Record<string, number> }[] }[]
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[]
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
}
function readGlb(b: Uint8Array): Raw {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('GLB: not a GLB file')
  let p = 12, json: Gltf | null = null, bin: Uint8Array | null = null
  while (p + 8 <= b.length) {
    const len = dv.getUint32(p, true), type = dv.getUint32(p + 4, true)
    const body = b.subarray(p + 8, p + 8 + len)
    if (type === 0x4e4f534a) json = JSON.parse(text(body)) as Gltf
    else if (type === 0x004e4942 && !bin) bin = body
    p += 8 + len
  }
  if (!json || !bin) throw new Error('GLB: needs its data inside the file')
  const g = json, data = bin
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const pos: number[] = [], col: number[] = []
  let anyCol = false
  const read = (ai: number, want: number): { get: (i: number, k: number) => number; count: number; comps: number } | null => {
    const a = g.accessors?.[ai]
    if (!a || a.bufferView === undefined) return null
    const bv = g.bufferViews?.[a.bufferView]
    if (!bv || bv.buffer !== 0) return null
    const comps = a.type === 'VEC3' ? 3 : a.type === 'VEC4' ? 4 : 0
    if (comps < want) return null
    const size = a.componentType === 5126 ? 4 : a.componentType === 5123 ? 2 : a.componentType === 5121 ? 1 : 0
    if (!size) return null
    const stride = bv.byteStride || comps * size, base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (base + (a.count - 1) * stride + comps * size > view.byteLength) return null
    const get = (i: number, k: number) => { const o = base + i * stride + k * size; return size === 4 ? view.getFloat32(o, true) : size === 2 ? view.getUint16(o, true) / 65535 : view.getUint8(o) / 255 }
    return { get, count: a.count, comps }
  }
  const walk = (ni: number, m: number[], depth: number) => {
    const node = g.nodes?.[ni]
    if (!node || depth > 64) return
    const world = mul4(m, nodeMatrix(node))
    if (node.mesh !== undefined) for (const prim of g.meshes?.[node.mesh]?.primitives ?? []) {
      const P = prim.attributes.POSITION !== undefined ? read(prim.attributes.POSITION, 3) : null
      if (!P) continue
      const C = prim.attributes.COLOR_0 !== undefined ? read(prim.attributes.COLOR_0, 3) : null
      for (let i = 0; i < P.count; i++) {
        const x = P.get(i, 0), y = P.get(i, 1), z = P.get(i, 2)
        pos.push(world[0]! * x + world[4]! * y + world[8]! * z + world[12]!, world[1]! * x + world[5]! * y + world[9]! * z + world[13]!, world[2]! * x + world[6]! * y + world[10]! * z + world[14]!)
        if (C && i < C.count) { anyCol = true; col.push(C.get(i, 0) * 255, C.get(i, 1) * 255, C.get(i, 2) * 255) } else col.push(170, 170, 170)
      }
    }
    for (const c of node.children ?? []) walk(c, world, depth + 1)
  }
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? (g.nodes ?? []).map((_, i) => i).filter(i => !(g.nodes ?? []).some(n => n.children?.includes(i)))
  for (const r of roots) walk(r, I, 0)
  return { pos, col: anyCol ? col : [] }
}
// glTF matrices are column-major
function mul4(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!
  return o
}
function nodeMatrix(n: GltfNode): number[] {
  if (n.matrix && n.matrix.length === 16) return n.matrix
  const t = n.translation ?? [0, 0, 0], s = n.scale ?? [1, 1, 1]
  const q = qunit((n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number])
  const X = qrot(q, [s[0]!, 0, 0]), Y = qrot(q, [0, s[1]!, 0]), Z = qrot(q, [0, 0, s[2]!])
  return [X[0], X[1], X[2], 0, Y[0], Y[1], Y[2], 0, Z[0], Z[1], Z[2], 0, t[0]!, t[1]!, t[2]!, 1]
}

/**
 * Lines a scan up with the house from three or more points known in both: turn, move and size.
 * Null when there are fewer than three or they lie on one line.
 */
export function alignByPoints(pairs: { scan: Vec3; house: Vec3 }[]): Alignment | null {
  const s = similarity(pairs.map(p => p.scan), pairs.map(p => p.house), true)
  if (!s || !(s.scale > 0)) return null
  const n = pairs.length
  // with three points the leftover says little: never claim better than a centimetre
  const error = Math.max(0.01, 1.65 * s.rms * Math.sqrt(n / Math.max(1, n - 2.33)))
  return { pose: s.pose, scale: s.scale, error }
}

/** The same from anchors found in the scan: `seen` gives the middle of each mark in the scan's own coordinates. */
export function alignByAnchors(seen: { id: string; at: Vec3 }[], anchors: Anchor[]): Alignment | null {
  const pairs: { scan: Vec3; house: Vec3 }[] = []
  for (const s of seen) { const a = anchors.find(x => x.id === s.id); if (a?.pose) pairs.push({ scan: s.at, house: a.pose.pos }) }
  return alignByPoints(pairs)
}

/** The cloud in the house frame. */
export function applyAlignment(cloud: Cloud, fit: Alignment): Cloud {
  const positions = new Float32Array(cloud.count * 3)
  for (let i = 0; i < cloud.count; i++) {
    const p = add(scale(qrot(fit.pose.rot, [cloud.positions[i * 3]!, cloud.positions[i * 3 + 1]!, cloud.positions[i * 3 + 2]!]), fit.scale), fit.pose.pos)
    positions[i * 3] = p[0]; positions[i * 3 + 1] = p[1]; positions[i * 3 + 2] = p[2]
  }
  return { count: cloud.count, positions, colours: cloud.colours.slice() }
}
