// From the log to what is true now. Pure: the same rows always give the same state, on every device.
// Signatures were checked when a row was let in (house.ts); here the question is only "was the author allowed to say this?".

import type { Anchor, Keyframe, Rights, Room, Scan, Sighting, Thing, Vec3 } from '../model'
import type { Camera, Entry, MemberCard, Row } from './entries'
import { floorOf } from '../see/place'
import type { Sealed } from './keys'

/** Two devices' clocks may differ by this much before we say so. */
export const CLOCK_SLACK = 120_000

export interface CardVersion {
  eff: number; card: MemberCard; by: string
  /** Set when an owner changed what a guest may know: the guest's reports from before that the owner had and that
   *  the new card would not allow. Any other such report is refused, whatever date it claims. */
  keep?: Set<string>
}
export interface MemberRec { id: string; versions: CardVersion[]; revoked?: { eff: number; keep: Set<string>; by: string } }
export interface RoomVersion { eff: number; room: Room; gone: boolean; entryId: string }

/** A sighting with what the log knows about it. */
export interface SRec {
  entryId: string; e: Entry; s: Sighting
  /** The place of its entry in the order of the log (see `effOf`). */
  eff: number
  /** Its place among sightings: `eff`, moved back when the reporter said it happened earlier (a photo from yesterday). */
  order: number
  /** Our best knowledge of when it happened, on this device's clock. */
  when: number
  rx: number
  /** The rooms its place lies in, as they were when it was made. Decides who may know. */
  rooms: Room[]
  retracted?: { by: string; why?: string }
  /** The author's clock disagrees with the rest of the log; the time shown may be off. */
  clockDoubt: boolean
  /** A guest's report without a place ("I took it") of a thing that was not given to them: the earlier reports that
   *  had shown them the thing. Who may know none of those is not told this one either. */
  via?: SRec[]
}

export interface State {
  houseId: string; name: string; demo: boolean
  members: Map<string, MemberRec>
  rooms: Map<string, RoomVersion[]>
  anchors: Map<string, { anchor: Anchor; eff: number; entryId: string }>
  cameras: Map<string, { camera: Camera; eff: number; entryId: string }>
  things: Map<string, { thing: Thing; eff: number; entryId: string }>
  /** Oldest first. */
  sightings: SRec[]
  sightingByEntry: Map<string, SRec>
  keyframes: Map<string, { keyframe: Keyframe; eff: number; entryId: string }>
  scan: { mesh?: Scan['mesh']; meshEntry?: string; cloud?: string; cloudEntry?: string }
  epoch?: { n: number; sealed: Record<string, Sealed>; by: string; entryId: string }
  eff: Map<string, number>
  /** The latest moment in the log: what a new entry puts in `seen`. */
  maxEff: number
  /** Entries on this device that say something their author was not allowed to say. Kept, never shown. */
  refused: Map<string, string>
  rows: Map<string, Row>
}

/** Where an entry stands in the order: its author's clock, but never before anything that author had seen.
 *  The same on every device, whatever the clocks say. One wrong clock cannot put an answer before its question;
 *  it can only push the numbers up, which is why people are shown `when`, never this. */
export const effOf = (e: Entry, _rx?: number): number => Math.max(e.at, e.seen + 1)

export function cardAt(m: MemberRec | undefined, eff: number): MemberCard | undefined {
  if (!m) return undefined
  let found: MemberCard | undefined
  for (const v of m.versions) { if (v.eff <= eff) found = v.card; else break }
  return found
}
export const cardNow = (m: MemberRec | undefined): MemberCard | undefined => m?.versions[m.versions.length - 1]?.card

/** May this member act at that moment? (Not: may they do this particular thing.) */
function standing(m: MemberRec | undefined, eff: number, entryId: string, at: number = eff): MemberCard | undefined {
  const card = cardAt(m, eff)
  if (!m || !card) return undefined
  if (m.revoked && !m.revoked.keep.has(entryId) && !(m.revoked.by === m.id && eff < m.revoked.eff)) return undefined
  // The end of access is a time on the wall, so the author's own clock counts here; house.ts also refuses what an ended member hands in late.
  if (card.until !== undefined && at > card.until) return undefined
  return card
}

/** May this member see things right now? */
export function active(m: MemberRec | undefined, now: number): MemberCard | undefined {
  const card = cardNow(m)
  if (!m || !card || m.revoked) return undefined
  if (card.until !== undefined && now > card.until) return undefined
  return card
}

export function inside(floor: [number, number][], x: number, z: number): boolean {
  let hit = false
  for (let i = 0, j = floor.length - 1; i < floor.length; j = i++) {
    const [xi, zi] = floor[i]!
    const [xj, zj] = floor[j]!
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

export function roomAt(versions: RoomVersion[] | undefined, eff: number): Room | undefined {
  if (!versions || versions.length === 0) return undefined
  let v = versions[0]!
  for (const x of versions) { if (x.eff <= eff) v = x; else break }
  return v.gone ? undefined : v.room
}
export function roomNow(versions: RoomVersion[] | undefined): Room | undefined {
  const v = versions?.[versions.length - 1]
  return v && !v.gone ? v.room : undefined
}

/** The rooms a point lies in at a moment. A room named by the reporter counts too; a wrong name can only hide more, never less. */
export function roomsOf(rooms: Map<string, RoomVersion[]>, at: Vec3 | undefined, named: string | undefined, eff: number): Room[] {
  let hits: Room[] = []
  if (at) {
    for (const versions of rooms.values()) {
      const r = roomAt(versions, eff)
      if (r && inside(r.floor, at[0], at[2])) hits.push(r)
    }
    // Rooms above each other share a place on the plan: the height decides. A height that fits no room is a bad
    // measurement, and then every room on that spot counts (that can only hide more).
    const onFloor = hits.filter((r) => { const y0 = floorOf(r); return at[1] >= y0 - 0.3 && at[1] <= y0 + r.height + 0.1 })
    if (onFloor.length) hits = onFloor
  }
  const claimed = named ? roomAt(rooms.get(named), eff) : undefined
  if (!claimed) return hits
  // Rooms on different floors overlap on the plan. If the named room is one of them, the reporter knows best which floor.
  if (hits.length === 0 || hits.some((r) => r.id === claimed.id)) return [claimed]
  return [...hits, claimed]
}

/** May this member know what happens in this room (as the room is described in `room`)? */
export function mayKnow(card: MemberCard, room: Room): boolean {
  if (card.rights === 'guest' && !card.rooms?.includes(room.id)) return false
  return !room.onlyFor || room.onlyFor.includes(card.id)
}

export function inRooms(card: MemberCard, rooms: Room[], grantedThing: boolean): boolean {
  // No room at all: the hall of a house without a plan, or "I took it". The circle knows; a guest only for a thing they were given.
  if (rooms.length === 0) return card.rights !== 'guest' || grantedThing
  return rooms.every((r) => mayKnow(card, r))
}

/** May a member with this card be told of this sighting? */
export function seesSighting(card: MemberCard, rec: SRec): boolean {
  if (rec.e.a === card.id) return true
  if (!inRooms(card, rec.rooms, !!card.things?.includes(rec.s.thingId))) return false
  return !rec.via || rec.via.some((v) => v.e.a === card.id || inRooms(card, v.rooms, !!card.things?.includes(v.s.thingId)))
}

/** What a guest may report: a thing given to them, anywhere; any thing at a place inside a room opened to them; and
 *  without a place ("I took it") a thing that an earlier report had shown them. `rooms`: where the place lies;
 *  `earlier`: the reports of that thing before this one. Returns the reports it leans on (none for the first two
 *  cases), or nothing when the guest may not write it. Members and owners are not asked: `CAN` is their rule.
 *
 *  A place counts when its point lies inside a room on the guest's list, and a room it names is on that list. Both
 *  can be checked by every device that can have the entry: the list is in the guest's card, and whoever does not know
 *  the room finds the point in no room at all and says no too. A name alone is not enough: a point inside the study
 *  with the word "kitchen" on it would be accepted by exactly the devices that do not know the study. */
export function guestLeans(card: MemberCard, s: Sighting, rooms: Room[], earlier: Iterable<SRec>): SRec[] | undefined {
  if (card.things?.includes(s.thingId)) return []
  if (s.place) {
    const at = s.place.at
    if (!Array.isArray(at) || (s.place.roomId && !card.rooms?.includes(s.place.roomId))) return undefined
    return rooms.some((r) => mayKnow(card, r) && inside(r.floor, at[0], at[2])) ? [] : undefined
  }
  const roots = new Set<SRec>()
  for (const r of earlier) if (seesSighting(card, r)) for (const x of r.via ?? [r]) roots.add(x)
  return roots.size ? [...roots] : undefined
}

const CAN: Record<Exclude<Entry['b']['t'], 'genesis' | 'member' | 'revoke' | 'epoch'>, Rights[]> = {
  room: ['owner'], camera: ['owner'],
  anchor: ['owner', 'member'], thing: ['owner', 'member'], keyframe: ['owner', 'member'], scan: ['owner', 'member'],
  sighting: ['owner', 'member', 'guest'], retract: ['owner', 'member', 'guest'],
}

export function build(houseId: string, rowList: Iterable<Row>): State {
  const st: State = {
    houseId, name: '', demo: false, members: new Map(), rooms: new Map(), anchors: new Map(), cameras: new Map(), things: new Map(),
    sightings: [], sightingByEntry: new Map(), keyframes: new Map(), scan: {}, eff: new Map(), maxEff: 0, refused: new Map(), rows: new Map(),
  }
  const rows: { row: Row; eff: number }[] = []
  for (const row of rowList) {
    if (st.rows.has(row.id)) continue
    st.rows.set(row.id, row)
    const eff = effOf(row.e)
    st.eff.set(row.id, eff)
    if (eff > st.maxEff) st.maxEff = eff
    rows.push({ row, eff })
  }
  rows.sort((a, b) => a.eff - b.eff || (a.row.id < b.row.id ? -1 : 1))
  const no = (id: string, why: string): void => { st.refused.set(id, why) }
  const owners = (eff: number): number => {
    let n = 0
    for (const m of st.members.values()) if (!m.revoked && cardAt(m, eff)?.rights === 'owner') n++
    return n
  }

  // 1. Who is in the circle, and who said so.
  // A removed member may not slip in entries about the circle with an old date: what the owner did not list in `keep`
  // is refused, whatever time it claims. Finding those needs the removals first, so this runs until nothing changes.
  const banned = new Map<string, string>()
  for (let round = 0; round < 8; round++) {
    st.members = new Map()
    st.epoch = undefined
    st.name = ''
    const said = new Map<string, string>()
    const accepted: { id: string; a: string }[] = []
    for (const { row, eff } of rows) {
      const e = row.e
      const b = e.b
      if (b.t === 'genesis') {
        if (e.id !== houseId || e.h !== '' || e.a !== b.founder.id) { said.set(e.id, 'not the first entry of this house'); continue }
        st.name = b.house.name
        st.demo = !!b.house.demo
        st.members.set(b.founder.id, { id: b.founder.id, versions: [{ eff, card: { ...b.founder, rights: 'owner' }, by: e.a }] })
        continue
      }
      if (e.h !== houseId) { said.set(e.id, 'belongs to another house'); continue }
      if (b.t !== 'member' && b.t !== 'revoke' && b.t !== 'epoch') continue
      const ban = banned.get(e.id)
      if (ban) { said.set(e.id, ban); continue }
      const author = standing(st.members.get(e.a), eff, e.id, e.at)
      const isOwner = author?.rights === 'owner'
      if (b.t === 'member') {
        if (!isOwner) { said.set(e.id, 'only an owner admits or changes a member'); continue }
        const old = st.members.get(b.card.id)
        if (old?.revoked) { said.set(e.id, 'that access was taken away; a new invitation is needed'); continue }
        const before = cardNow(old)
        if (before && (before.sign.key !== b.card.sign.key || before.box.key !== b.card.box.key)) { said.set(e.id, 'a member cannot get other keys'); continue }
        if (before?.rights === 'owner' && b.card.rights !== 'owner' && owners(eff) <= 1) { said.set(e.id, 'a house needs an owner'); continue }
        const keep = Array.isArray(b.keep) ? { keep: new Set(b.keep) } : {}
        if (old) old.versions.push({ eff, card: b.card, by: e.a, ...keep })
        else st.members.set(b.card.id, { id: b.card.id, versions: [{ eff, card: b.card, by: e.a }] })
      } else if (b.t === 'revoke') {
        const target = st.members.get(b.memberId)
        if (!target || target.revoked) { said.set(e.id, 'nobody to remove'); continue }
        if (!isOwner && !(author && e.a === b.memberId)) { said.set(e.id, 'only an owner takes access away'); continue }
        if (cardAt(target, eff)?.rights === 'owner' && owners(eff) <= 1) { said.set(e.id, 'a house needs an owner'); continue }
        target.revoked = { eff, keep: new Set(b.keep), by: e.a }
      } else {
        if (!isOwner) { said.set(e.id, 'only an owner changes the secret'); continue }
        if (!st.epoch || b.n > st.epoch.n) st.epoch = { n: b.n, sealed: b.sealed, by: e.a, entryId: e.id }
      }
      accepted.push({ id: e.id, a: e.a })
    }
    let again = false
    for (const x of accepted) {
      const r = st.members.get(x.a)?.revoked
      if (r && r.by !== x.a && !r.keep.has(x.id)) { banned.set(x.id, 'written by a removed member and not known to the owner at the time'); again = true }
    }
    if (!again || round === 7) { for (const [id, why] of said) no(id, why); break }
  }

  const allowed = (e: Entry, eff: number): MemberCard | undefined => {
    const card = standing(st.members.get(e.a), eff, e.id, e.at)
    if (!card) { no(e.id, 'the author was not in the circle then'); return undefined }
    const can = CAN[e.b.t as keyof typeof CAN] as Rights[] | undefined
    // A kind of entry this version does not know (there is, on purpose, none for where a person is) says nothing.
    if (!can) { no(e.id, 'not a kind of entry this house keeps'); return undefined }
    if (!can.includes(card.rights)) { no(e.id, `a ${card.rights} may not write this`); return undefined }
    return card
  }

  // 2. Rooms and cameras first: they decide where a sighting lies and who may sign for a camera.
  for (const { row, eff } of rows) {
    const e = row.e
    const b = e.b
    if (e.h !== houseId || (b.t !== 'room' && b.t !== 'camera') || !allowed(e, eff)) continue
    if (b.t === 'room') {
      const list = st.rooms.get(b.room.id) ?? []
      list.push({ eff, room: b.room, gone: !!b.gone, entryId: e.id })
      st.rooms.set(b.room.id, list)
    } else if (b.gone) st.cameras.delete(b.camera.id)
    else st.cameras.set(b.camera.id, { camera: b.camera, eff, entryId: e.id })
  }

  // 3. Everything else, in order.
  // A sighting's id is its author's to choose, so it counts per author: nobody can take another's id and push
  // that person's report out with an entry that claims an earlier time. The same author using an id again is saying
  // it again: the later one stands and the earlier one counts as withdrawn by them. (It is not refused: a device that
  // may see only one of the two must come to the same answer as a device that sees both and is asked for that one.)
  const sightingIds = new Map<string, SRec>()
  const byThing = new Map<string, SRec[]>()
  for (const { row, eff } of rows) {
    const e = row.e
    const b = e.b
    if (e.h !== houseId) continue
    switch (b.t) {
      case 'anchor':
        if (!allowed(e, eff)) break
        if (b.gone) st.anchors.delete(b.anchor.id); else st.anchors.set(b.anchor.id, { anchor: b.anchor, eff, entryId: e.id })
        break
      case 'thing':
        if (allowed(e, eff)) st.things.set(b.thing.id, { thing: b.thing, eff, entryId: e.id })
        break
      case 'keyframe':
        if (!allowed(e, eff)) break
        if (b.gone) st.keyframes.delete(b.keyframe.id); else st.keyframes.set(b.keyframe.id, { keyframe: b.keyframe, eff, entryId: e.id })
        break
      case 'scan':
        if (!allowed(e, eff)) break
        if (b.mesh !== undefined) { st.scan.mesh = b.mesh ?? undefined; st.scan.meshEntry = b.mesh ? e.id : undefined }
        if (b.cloud !== undefined) { st.scan.cloud = b.cloud ?? undefined; st.scan.cloudEntry = b.cloud ? e.id : undefined }
        break
      case 'sighting': {
        const card = allowed(e, eff)
        if (!card) break
        const s = b.sighting
        // "Who" is the signer. A sighting that names somebody else is not let in.
        if (s.by.kind === 'member' ? s.by.id !== e.a : st.cameras.get(s.by.id)?.camera.hostId !== e.a) { no(e.id, 'signed by somebody other than the one it names'); break }
        const key = e.a + '\n' + s.id
        const rooms = roomsOf(st.rooms, s.place?.at, s.place?.roomId, eff)
        const earlier = byThing.get(s.thingId) ?? []
        let via: SRec[] | undefined
        if (card.rights === 'guest') {
          // Judged by the guest's card at this point of the log, so every device that has the entry says the same.
          via = guestLeans(card, s, rooms, earlier)
          if (!via) { no(e.id, 'a guest reports only things given to them, or things in a room opened to them'); break }
          // A date inside the time a room was open does not help once the owner has closed it and did not have this report then.
          const late = st.members.get(e.a)?.versions.some((v) => v.eff > eff && v.keep && !v.keep.has(e.id) && !guestLeans(v.card, s, rooms, earlier))
          if (late) { no(e.id, 'a report for a room or thing that was closed to this guest before the report reached the owner'); break }
        }
        const back = Math.max(0, e.at - s.at)
        // `seen` is a time we can lean on only while it is not in this device's future (a wrong clock somewhere pushed it up).
        const seenOk = e.seen <= row.rx + CLOCK_SLACK
        const rec: SRec = {
          entryId: e.id, e, s, eff, rx: row.rx, order: eff - back, 
          // The author's own clock, unless it is behind what they had already seen: then that is the earliest it can have been.
          when: Math.min(row.rx, seenOk && e.at < e.seen - CLOCK_SLACK ? e.seen : e.at) - back, rooms,
          clockDoubt: e.at > row.rx + CLOCK_SLACK || (seenOk && e.at < e.seen - CLOCK_SLACK),
          ...(via?.length ? { via } : {}),
        }
        const again = sightingIds.get(key)
        if (again && !again.retracted) again.retracted = { by: e.a, why: 'reported again' }
        sightingIds.set(key, rec)
        earlier.push(rec)
        byThing.set(s.thingId, earlier)
        st.sightings.push(rec)
        st.sightingByEntry.set(e.id, rec)
        break
      }
      case 'retract': {
        const card = allowed(e, eff)
        if (!card) break
        const target = st.sightingByEntry.get(b.entryId)
        // Not here (yet), or hidden from this device: keep the entry, it takes effect when the sighting arrives.
        if (!target) break
        if (target.e.a !== e.a && card.rights !== 'owner') { no(e.id, 'only the reporter or an owner withdraws a sighting'); break }
        target.retracted = { by: e.a, why: b.why }
        break
      }
      case 'genesis': case 'member': case 'revoke': case 'epoch': case 'room': case 'camera': break
      default: allowed(e, eff); break
    }
  }
  st.sightings.sort((a, b) => a.order - b.order || (a.entryId < b.entryId ? -1 : 1))
  // A withdrawal may sort before the sighting it withdraws when clocks differ: apply those too.
  for (const { row, eff } of rows) {
    const b = row.e.b
    if (b.t !== 'retract' || st.refused.has(row.id)) continue
    const target = st.sightingByEntry.get(b.entryId)
    if (!target || target.retracted) continue
    const card = standing(st.members.get(row.e.a), eff, row.id, row.e.at)
    if (card && (target.e.a === row.e.a || card.rights === 'owner')) target.retracted = { by: row.e.a, why: b.why }
    else if (card) no(row.id, 'only the reporter or an owner withdraws a sighting')
  }
  return st
}
