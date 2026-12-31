// Where is the thing? From its label in a photo, or from a tap on the photo.
import type { House, Lens, Place, Pose, Room, Vec3 } from '../model'
import type { CodeHit } from './codes'
import { add, apply, cross, dist, qrot, ray, scale, sub, unit, type P2 } from './math'
import { asLens, focalDoubtOf, k1DoubtOf, k1Of, markSpread, poseFromMarks, radius90, squarePose, straightHits, unbend, type SureLens } from './pose'
import type { Cloud } from './depth'

/** A level surface things can lie on, such as a table top: its height and outline as [x, z]. */
export interface Surface { y: number; outline: [number, number][] }

/** A camera pose that is already known: the `ok` answer of `poseFromMarks` or the `known` answer of `matchPicture`. */
export interface KnownCamera { pose: Pose; doubt: number; turnDoubt: number; known?: true; ok?: true; cov?: number[]; about?: Vec3; anchorVar?: number }

export type PlaceAsk =
  | { thingId?: string; /** Outer edge of the label's black frame in metres, by thing id. */ labelSizes: Record<string, number>; camera?: KnownCamera }
  | { tap: P2; /** Distance in metres along the view to the tapped point, if known. */ depth?: number; /** Its relative 1-sigma (default 0.1). */ depthDoubt?: number; surfaces?: Surface[]; cloud?: Cloud; camera?: KnownCamera }

export type Placed = { ok: true; places: { place: Place; thingId?: string }[] } | { ok: false; why: 'camera-unknown' | 'no-label' | 'label-size-unknown' | 'nothing-there' }

function inside(poly: [number, number][], x: number, z: number): boolean {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}
/** Height of a room's floor: measured (`floorY`) where the scan filled it in, otherwise a guess from the storey: each is taken to be as high as the room plus 0.3 m of ceiling. */
export const floorOf = (r: Room): number => r.floorY ?? r.level * (r.height + 0.3)

/**
 * Measures the floor of every room from the scan's cloud and returns the rooms with `floorY` filled in where that
 * was possible. The floor is the lowest wide level surface inside the room's outline, looked for within a metre of
 * the guess. Rooms with too few points keep what they had.
 */
export function measureFloors(rooms: Room[], cloud: Cloud): { rooms: Room[]; measured: string[] } {
  const measured: string[] = []
  const out = rooms.map(room => {
    const guess = room.floorY ?? room.level * (room.height + 0.3)
    const BIN = 0.02, lo = guess - 1, n = Math.round(2 / BIN)
    const hist = new Float64Array(n), sum = new Float64Array(n)
    const p = cloud.positions
    for (let i = 0; i < cloud.count; i++) {
      const y = p[i * 3 + 1]!
      const b = Math.floor((y - lo) / BIN)
      if (b < 0 || b >= n || !inside(room.floor, p[i * 3]!, p[i * 3 + 2]!)) continue
      hist[b]!++; sum[b]! += y
    }
    // a level surface shows as two neighbouring bins that hold far more than the walls leave in every bin
    let top = 0, total = 0
    for (let b = 0; b + 1 < n; b++) { top = Math.max(top, hist[b]! + hist[b + 1]!); total += hist[b]! }
    if (total < 200 || top < 60) return room
    for (let b = 0; b + 1 < n; b++) {
      const c = hist[b]! + hist[b + 1]!
      if (c >= 0.3 * top && c >= 6 * total / n) {           // the lowest one that is wide enough: tables are higher, and smaller
        const b2 = hist[b + 2] !== undefined && hist[b + 1]! + hist[b + 2]! > c ? b + 1 : b
        measured.push(room.id)
        return { ...room, floorY: (sum[b2]! + sum[b2 + 1]!) / (hist[b2]! + hist[b2 + 1]!) }
      }
    }
    return room
  })
  return { rooms: out, measured }
}
export function roomAt(house: House, p: Vec3): string | undefined {
  for (const r of house.rooms) {
    const y0 = floorOf(r)
    if (p[1] >= y0 - 0.3 && p[1] <= y0 + r.height + 0.1 && inside(r.floor, p[0], p[2])) return r.id
  }
  return undefined
}

/**
 * Places the things of a photo in the house.
 * With `labelSizes`: every thing label in the photo (or only `thingId`), measured against the anchors: 'label-and-anchor'.
 * With `tap`: the point the person touched, found by `depth`, a point cloud, or the floors, walls and `surfaces`
 * of the house: 'marked-in-photo', with more doubt.
 * `camera` may be given when the camera's pose is already known. Given the answer of `matchPicture`, a label's
 * place is marked 'label-and-match'.
 */
export function placeThing(photo: { lens: Lens | SureLens; hits: CodeHit[] }, house: House, ask: PlaceAsk): Placed {
  const lens = asLens(photo.lens), fd = focalDoubtOf(photo.lens), k1 = k1Of(photo.lens), kd = k1DoubtOf(photo.lens)
  const hits = straightHits(photo.hits, lens, k1)
  let cam: KnownCamera
  if (ask.camera) cam = ask.camera
  else {
    const fix = poseFromMarks(photo.hits, photo.lens, house.anchors)       // straightens the hits itself
    if (!fix.ok) return { ok: false, why: 'camera-unknown' }
    cam = fix
  }
  const byMatch = cam.known === true
  // How far a point seen at `pc` (camera frame) may be off in the house because the camera's pose is. The camera's
  // place and direction err together (it swings about the anchors), so the full covariance is used where there is one.
  const carried = (pc: Vec3, at: Vec3): number => {
    const range = Math.hypot(...pc)
    // a point at the edge of a picture whose bending is not known exactly: off by kd * r^3 focal lengths
    const rr = Math.hypot(pc[0], pc[1]) / Math.max(1e-9, -pc[2]), edge = (range * kd * rr * rr * rr) ** 2
    if (!cam.cov || !cam.about) return (cam.doubt / 1.65) ** 2 + (range * cam.turnDoubt / 1.65) ** 2 + (range * fd) ** 2 + edge
    const C = cam.cov
    const J: number[][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    for (const e of axes) { const col = qrot(cam.pose.rot, cross(e, pc)); for (let a = 0; a < 3; a++) J[a]!.push(col[a]!) }
    let v = 0
    for (let a = 0; a < 3; a++) for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) v += J[a]![i]! * C[i * 6 + j]! * J[a]![j]!
    // a wrong focal length scales the whole view about the camera: seen from the anchors, the point moves with its distance from them
    return Math.max(v, 0) + (fd * dist(at, cam.about)) ** 2 + (cam.anchorVar ?? 0) + edge
  }

  if ('tap' in ask) {
    const tap = unbend(lens, ask.tap, k1)
    const dir = qrot(cam.pose.rot, ray(lens, tap))            // depth 1 along the view
    const eye = cam.pose.pos
    let depth = ask.depth, rel = ask.depthDoubt ?? 0.1, extra = 0
    if (depth === undefined && ask.cloud) {
      const d = cloudDepth(ask.cloud, eye, dir)
      if (d !== null) { depth = d; rel = 0.08; extra = 0.03 }
    }
    if (depth === undefined) {
      // nearest crossing with a floor, a wall or a level surface
      let best = Infinity
      const hit = (t: number) => { if (t > 0.05 && t < best) best = t }
      for (const s of ask.surfaces ?? []) {
        if (Math.abs(dir[1]) < 1e-9) continue
        const t = (s.y - eye[1]) / dir[1]
        if (t > 0 && inside(s.outline, eye[0] + dir[0] * t, eye[2] + dir[2] * t)) hit(t)
      }
      for (const r of house.rooms) {
        const y0 = floorOf(r)
        if (Math.abs(dir[1]) > 1e-9) {
          const t = (y0 - eye[1]) / dir[1]
          if (t > 0 && inside(r.floor, eye[0] + dir[0] * t, eye[2] + dir[2] * t)) hit(t)
        }
        for (let i = 0; i < r.floor.length; i++) {
          const a = r.floor[i]!, b = r.floor[(i + 1) % r.floor.length]!
          const ex = b[0] - a[0], ez = b[1] - a[1]
          const den = dir[0] * ez - dir[2] * ex
          if (Math.abs(den) < 1e-9) continue
          const t = ((a[0] - eye[0]) * ez - (a[1] - eye[2]) * ex) / den
          const u = ((a[0] - eye[0]) * dir[2] - (a[1] - eye[2]) * dir[0]) / den
          const y = eye[1] + dir[1] * t
          if (t > 0 && u >= 0 && u <= 1 && y >= y0 && y <= y0 + r.height) hit(t)
        }
      }
      if (!Number.isFinite(best)) return { ok: false, why: 'nothing-there' }
      // Furniture is not in the plan: the thing may lie on something in front of the surface that was hit.
      depth = best; rel = 0.12; extra = 0.25
    }
    const at = add(eye, scale(dir, depth))
    const range = dist(at, eye)
    const variance = carried(scale(ray(lens, tap), depth), at) + (range * rel) ** 2 + (range * 3 / lens.fx) ** 2 + extra * extra
    return { ok: true, places: [{ place: { at, doubt: radius90(variance), how: 'marked-in-photo', roomId: roomAt(house, at) } }] }
  }

  const labels = hits.filter(h => h.kind === 'thing' && (ask.thingId === undefined || h.id === ask.thingId))
  if (!labels.length) return { ok: false, why: 'no-label' }
  const places: { place: Place; thingId?: string }[] = []
  for (const h of labels) {
    const size = ask.labelSizes[h.id]
    if (!(size! > 0)) continue
    const sigma = Math.max(0.3, h.sharp)
    const sq = squarePose(h.corners, lens, size!, sigma)
    if (!sq) continue
    const at = apply(cam.pose, sq.pose.pos)
    const variance = carried(sq.pose.pos, at) + markSpread(sq, sigma, 0)
    places.push({ thingId: h.id, place: { at, doubt: radius90(variance), how: byMatch ? 'label-and-match' : 'label-and-anchor', roomId: roomAt(house, at) } })
  }
  if (!places.length) return { ok: false, why: 'label-size-unknown' }
  return { ok: true, places }
}

/** Depth along the view of the first cloud points close to a ray. */
function cloudDepth(cloud: Cloud, eye: Vec3, dir: Vec3): number | null {
  const u = unit(dir), len = Math.hypot(...dir)
  const near: number[] = []
  const p = cloud.positions
  for (let i = 0; i < cloud.count; i++) {
    const v = sub([p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!], eye)
    const along = v[0] * u[0] + v[1] * u[1] + v[2] * u[2]
    if (along < 0.1) continue
    const off2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - along * along
    const reach = 0.02 + along * 0.012
    if (off2 < reach * reach) near.push(along)
  }
  if (near.length < 3) return null
  near.sort((a, b) => a - b)
  // the front surface: the nearest tenth, but not a lone speck
  return near[Math.min(near.length - 1, Math.max(1, Math.floor(near.length * 0.1)))]! / len
}
