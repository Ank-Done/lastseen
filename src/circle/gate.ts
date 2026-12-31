// The gate. One question decides everything a member, a guest, an agent or a shared copy may read:
//   sees(state, row, memberId, now)
// The view of a member is rebuilt from exactly the rows that member sees, so a device answering for somebody
// else gives the same answer as that person's own device would, and what is cut out never reaches the result.

import type { House, Member, Room, Sighting, Thing } from '../model'
import type { Camera, MemberCard, Row, SignedStub } from './entries'
import type { SRec, State } from './state'
import { active, build, cardNow, inRooms, mayKnow, roomNow, roomsOf, seesSighting } from './state'

// The rules for one room and one sighting live in state.ts, because the log itself needs them to judge a guest's report.
export { mayKnow, seesSighting }

/** The gate. May this member have this entry? `now` ends access that had an end. */
export function sees(st: State, row: Row, memberId: string, now: number): boolean {
  const card = active(st.members.get(memberId), now)
  if (!card) return false
  const e = row.e
  const b = e.b
  if (b.t === 'genesis' || b.t === 'member' || b.t === 'revoke' || b.t === 'epoch') return true
  if (st.refused.has(row.id)) return false
  if (e.a === memberId) return true
  const eff = st.eff.get(row.id) ?? 0
  switch (b.t) {
    // Every camera is known to everybody in the circle, guests too. Nobody is watched by a camera they cannot know about.
    case 'camera': return true
    case 'room': {
      if (mayKnow(card, b.room)) return true
      // Whoever knew the room learns that it changed (went private, or its members changed), not what happens in it afterwards.
      const versions = st.rooms.get(b.room.id) ?? []
      const i = versions.findIndex((v) => v.entryId === row.id)
      const before = i > 0 ? versions[i - 1] : undefined
      return !!before && !before.gone && mayKnow(card, before.room)
    }
    case 'anchor': return inRooms(card, roomsOf(st.rooms, b.anchor.pose?.pos, undefined, eff), false)
    case 'keyframe': return inRooms(card, roomsOf(st.rooms, b.keyframe.pose.pos, b.keyframe.roomId, eff), false)
    case 'scan': {
      // A mesh or a cloud of the whole house shows every room. Only for those who may know every room.
      if (card.rights === 'guest') return false
      for (const versions of st.rooms.values()) { const r = roomNow(versions); if (r && !mayKnow(card, r)) return false }
      return true
    }
    case 'thing':
      if (card.rights !== 'guest' || card.things?.includes(b.thing.id)) return true
      return st.sightings.some((r) => r.s.thingId === b.thing.id && seesSighting(card, r))
    case 'sighting': { const rec = st.sightingByEntry.get(row.id); return !!rec && seesSighting(card, rec) }
    case 'retract': { const rec = st.sightingByEntry.get(b.entryId); return !!rec && seesSighting(card, rec) }
    default: return false
  }
}

// ---- what a reader gets

/** A sighting as a reader gets it. */
export interface Seen {
  sighting: Sighting; entryId: string
  /** Position in the order of events; larger is later. */
  order: number
  /** Where its entry stands in the log, and how far into the log its reporter had read when writing it.
   *  A report is news to another one's author when `logged` is above that one's `knew`. */
  logged: number
  knew: number
  /** Our best knowledge of when it happened, on this device's clock. */
  when: number
  by?: Member; camera?: Camera; room?: Room
  retracted?: { by: string; why?: string }
  clockDoubt: boolean
}
/** For the owner of a thing only: somebody reported it, at a place the owner may not know. Who, when, what; never where. */
export interface Withheld { thingId: string; what: Sighting['what']; when: number; order: number; by?: Member }

export interface View {
  now: number
  /** The asker, if they are in the circle and their access has not ended. Without it everything below is empty. */
  me?: Member
  house: House
  things: Thing[]
  /** Newest first, withdrawn ones included (marked). */
  sightings: Seen[]
  withheld: Withheld[]
  members: Member[]
  cameras: Camera[]
  /** The asker knew a room that was closed to them since. Rooms they never knew are not counted: their device never heard of them. */
  someRoomsClosed: boolean
  /** Who is told what, by member id, as far as the asker may know it. `rooms`: who may know what happens in each room
   *  of `house.rooms`. `things`: who is told where each thing of `things` is now (they may have its newest report).
   *  Read it through `House.whoSees`. */
  seers?: { rooms: Record<string, string[]>; things: Record<string, string[]> }
}

/** Where a notice stands in the order of the log. */
export const stubOrder = (s: SignedStub): number => Math.min(Math.max(s.stub.at, s.stub.seen + 1), s.top ?? Infinity)

export const asMember = (c: MemberCard): Member => ({ id: c.id, name: c.name, colour: c.colour, rights: c.rights, ...(c.until !== undefined ? { until: c.until } : {}) })


/** The latest sighting of each of this member's own things that they may not see. */
export function hiddenFromOwner(st: State, memberId: string, now: number): SRec[] {
  const card = active(st.members.get(memberId), now)
  if (!card) return []
  const out: SRec[] = []
  for (const { thing } of st.things.values()) {
    if (thing.ownerId !== memberId) continue
    let last: SRec | undefined
    for (const r of st.sightings) if (r.s.thingId === thing.id && !r.retracted) last = r
    if (last && !seesSighting(card, last)) out.push(last)
  }
  return out
}

export function viewFor(full: State, askerId: string, now: number, stubs: SignedStub[] = []): View {
  const empty: House = { id: full.houseId, name: '', rooms: [], anchors: [], scan: { keyframes: [] } }
  const card = active(full.members.get(askerId), now)
  if (!card) return { now, house: empty, things: [], sightings: [], withheld: [], members: [], cameras: [], someRoomsClosed: false }

  const rows: Row[] = []
  for (const row of full.rows.values()) if (sees(full, row, askerId, now)) rows.push(row)
  const st = build(full.houseId, rows)

  const member = (id: string): Member | undefined => { const c = cardNow(st.members.get(id)); return c ? asMember(c) : undefined }
  const rooms: Room[] = []
  let someRoomsClosed = false
  for (const versions of st.rooms.values()) { const r = roomNow(versions); if (r && mayKnow(card, r)) rooms.push(r); else if (r) someRoomsClosed = true }
  const roomIds = new Set(rooms.map((r) => r.id))

  const sightings: Seen[] = st.sightings.map((r) => {
    const room = r.rooms.find((x) => roomIds.has(x.id))
    return {
      sighting: r.s, entryId: r.entryId, order: r.order, logged: r.eff, knew: r.e.seen, when: r.when, clockDoubt: r.clockDoubt,
      ...(r.s.by.kind === 'member' ? { by: member(r.s.by.id) } : { camera: st.cameras.get(r.s.by.id)?.camera, by: member(r.e.a) }),
      ...(room ? { room: roomNow(st.rooms.get(room.id)) ?? room } : {}),
      ...(r.retracted ? { retracted: r.retracted } : {}),
    }
  }).reverse()

  // Told to the owner of a thing: that it was reported somewhere they may not look, by whom and when.
  const withheld = new Map<string, Withheld>()
  for (const r of hiddenFromOwner(full, askerId, now)) withheld.set(r.s.thingId, { thingId: r.s.thingId, what: r.s.what, when: r.when, order: r.order, by: member(r.e.a) })
  for (const signed of stubs) {
    const stub = signed.stub
    if (st.things.get(stub.thingId)?.thing.ownerId !== askerId) continue
    const order = stubOrder(signed)
    const old = withheld.get(stub.thingId)
    if (!old || old.order < order) withheld.set(stub.thingId, { thingId: stub.thingId, what: stub.what, when: stub.at, order, by: member(stub.a) })
  }
  // A notice is void once the asker can see something later about the thing.
  for (const s of sightings) {
    const w = withheld.get(s.sighting.thingId)
    if (w && !s.retracted && s.order >= w.order) withheld.delete(s.sighting.thingId)
  }

  const seenThings = new Set(st.sightings.map((r) => r.s.thingId))
  const things: Thing[] = []
  for (const { thing } of st.things.values()) if (card.rights !== 'guest' || card.things?.includes(thing.id) || seenThings.has(thing.id)) things.push(thing)

  const members: Member[] = []
  const cards: MemberCard[] = []
  for (const m of st.members.values()) { const c = active(m, now); if (c) { members.push(asMember(c)); cards.push(c) } }

  // Who is told what. Worked out from the asker's own rows only, so it gives nothing away that the rows did not.
  const seers = { rooms: {} as Record<string, string[]>, things: {} as Record<string, string[]> }
  for (const r of rooms) seers.rooms[r.id] = cards.filter((c) => mayKnow(c, r)).map((c) => c.id)
  const newest = new Map<string, SRec>()
  for (const r of st.sightings) if (!r.retracted) newest.set(r.s.thingId, r)
  for (const t of things) {
    const row = st.rows.get(st.things.get(t.id)!.entryId)!
    const last = newest.get(t.id)
    seers.things[t.id] = cards.filter((c) => sees(st, row, c.id, now) && (!last || seesSighting(c, last))).map((c) => c.id)
  }

  return {
    now, me: asMember(card),
    house: {
      id: st.houseId, name: st.name, rooms, ...(st.demo ? { demo: true } : {}),
      anchors: [...st.anchors.values()].map((a) => a.anchor),
      scan: {
        ...(st.scan.mesh ? { mesh: st.scan.mesh } : {}), ...(st.scan.cloud ? { cloud: st.scan.cloud } : {}),
        keyframes: [...st.keyframes.values()].map((k) => k.keyframe).sort((a, b) => a.at - b.at),
      },
    },
    things, sightings, withheld: [...withheld.values()], members, cameras: [...st.cameras.values()].map((c) => c.camera), someRoomsClosed, seers,
  }
}

/** Everybody who may know what happens in a room now. Any member of the circle may ask: there are no hidden watchers. */
export function whoCanSee(st: State, roomId: string, now: number): Member[] {
  const room = roomNow(st.rooms.get(roomId))
  if (!room) return []
  const out: Member[] = []
  for (const m of st.members.values()) { const c = active(m, now); if (c && mayKnow(c, room)) out.push(asMember(c)) }
  return out
}

/** The picture ids a set of rows refers to. A picture travels only with a row that may travel. */
export function picturesOf(rows: Iterable<Row>): Set<string> {
  const ids = new Set<string>()
  for (const { e } of rows) {
    const b = e.b
    if (b.t === 'sighting' && b.sighting.picture) ids.add(b.sighting.picture)
    else if (b.t === 'thing' && b.thing.picture) ids.add(b.thing.picture)
    else if (b.t === 'keyframe' && !b.gone) ids.add(b.keyframe.picture)
    else if (b.t === 'scan') { if (b.mesh) ids.add(b.mesh.blob); if (b.cloud) ids.add(b.cloud) }
  }
  return ids
}

