// The faults an independent review proved (30 Dec 2026), each with the attack that showed it, and then the same
// attacks again at random: many authors, entries handed to devices in any order.
import { describe, expect, it } from 'vitest'
import type { Sighting } from '../model'
import { newId, text, utf8 } from '../store'
import { makeEntry, stubOf } from './entries'
import type { Body, Entry, Row, SignedStub } from './entries'
import type { View } from './gate'
import { openHome } from './home'
import { OLD_PLACE_MS } from './house'
import type { House, JoinAsk } from './house'
import { oneTimeKey } from './keys'
import type { Device } from './testkit'
import { DAY, HOUR, MIN, T0, bring, device, place, square } from './testkit'
import { toolsFor } from './tools'
import { memoryNet } from './transport'

const tick = (ms: number, ...ds: Device[]): void => { for (const d of ds) d.clock.t += ms }

/** Ana's house: a kitchen and a hall for the circle, a study only for Ana. Beto is a member; Caro is a guest of the kitchen. */
async function home3() {
  const net = memoryNet()
  const A = await device('A', net), B = await device('B', net), C = await device('C', net)
  const a = await A.home.createHouse({ name: 'Casa', me: { name: 'Ana', colour: '#c2410c' } })
  const asks: JoinAsk[] = []
  a.connect(A.transport, { confirmJoin: async (ask) => { asks.push(ask); return true } })
  await a.putRoom(square('kitchen', 'Kitchen', 0, 0))
  await a.putRoom(square('hall', 'Hall', 0, 10))
  await a.putRoom(square('study', 'Study', 10, 0, 4, [a.myId]))
  const b = await bring(net, a, A, B, { name: 'Beto' })
  const c = await bring(net, a, A, C, { name: 'Caro' }, { rights: 'guest', rooms: ['kitchen'], until: T0 + 200 * DAY })
  return { net, A, B, C, a, b, c }
}

/** An entry signed by `who` with any date they like: what a changed app could write. */
const forge = (who: House, at: number, s: Partial<Sighting> & { thingId: string }, seen = 0): Promise<Entry> =>
  makeEntry(who.identity, who.id, at, seen, { t: 'sighting', sighting: { id: newId(), at, by: { kind: 'member', id: who.myId }, what: 'seen', ...s } })
const refusedOn = (h: House, e: Entry): string | undefined => h.state.refused.get(e.id)
const all = (h: House): string => JSON.stringify([...h.allRows()])

describe('1. an id belongs to its author', () => {
  it('a guest or a member who reuses the id of somebody\'s sighting, with an earlier date, does not push that sighting out', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    const D = await device('D', net)
    const d = await bring(net, a, A, D, { name: 'Dora' })
    const keys = await a.putThing({ name: 'Keys' })
    await net.quiet()
    // Dora's phone is off: she will get the copies first and the real report last.
    net.setOnline('D', false)
    tick(HOUR, A, B, C, D)
    const s = await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    const byGuest = await forge(c, T0 + 30 * MIN, { id: s.id, thingId: keys.id, place: place(3, 3) })
    const byMember = await forge(b, T0 + 31 * MIN, { id: s.id, thingId: keys.id, what: 'took' })
    expect(await d.ingest([byGuest], c.myId)).toHaveLength(1)
    expect(await d.ingest([byMember], b.myId)).toHaveLength(1)
    expect(await a.ingest([byGuest], c.myId)).toHaveLength(1)
    expect(await a.ingest([byMember], b.myId)).toHaveLength(1)
    net.setOnline('D', true)
    await net.quiet()
    for (const h of [a, b, d]) {
      expect(h.whereIs('keys')).toMatchObject({ state: 'measured', who: { name: 'Ana' }, last: { id: s.id, place: { at: [1, 0.8, 1] } } })
      expect(h.trail(keys.id)).toHaveLength(3)
      expect(h.state.refused.size).toBe(0)
    }
    expect(c.whereIs('keys')).toMatchObject({ state: 'measured', who: { name: 'Ana' } })
    // A correction by its id withdraws the reporter's own sighting, not the copy that sorts first.
    await a.correct(s.id)
    await net.quiet()
    const withdrawn = (h: House): (string | undefined)[] => h.trail(keys.id).flatMap((x) => (x.kind === 'sighting' && x.seen.retracted ? [x.seen.by?.name] : []))
    expect(withdrawn(a)).toEqual(['Ana'])
    expect(withdrawn(d)).toEqual(['Ana'])
    // The same member using an id again says it again: the later one stands, the earlier one counts as withdrawn.
    const again = await forge(b, T0 + 40 * MIN, { id: s.id, thingId: keys.id, place: place(2, 2) })
    await a.ingest([again], b.myId)
    const byBeto = a.trail(keys.id).flatMap((x) => (x.kind === 'sighting' && x.seen.by?.name === 'Beto' ? [[x.seen.sighting.what, !!x.seen.retracted]] : []))
    expect(byBeto).toEqual([['seen', false], ['took', true]])
  })

  it('the other kinds of record: a guest cannot write them at all, and a member\'s earlier date does not win', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    tick(HOUR, A, B, C)
    const keys = await a.putThing({ name: 'Keys', ownerId: a.myId })
    const s = await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await a.putAnchor({ id: 'door', name: 'Door', size: 0.1, pose: { pos: [1, 1, 1], rot: [0, 0, 0, 1] } })
    await net.quiet()
    const sEntry = [...a.allRows()].find((r) => r.e.b.t === 'sighting')!.id
    const shot = (h: House): string => { const v = h.view(); return JSON.stringify([v.things, v.house.rooms, v.house.anchors, v.members, v.cameras, v.sightings.map((x) => [x.entryId, x.retracted])]) }
    const before = shot(a)
    const card = a.card(c.myId)!
    const early = T0 + MIN
    const bodies: Body[] = [
      { t: 'thing', thing: { id: keys.id, name: 'Mine now', otherNames: [], ownerId: c.myId } },
      { t: 'room', room: square('study', 'Open study', 10, 0) },
      { t: 'room', room: square('kitchen', 'Kitchen', 0, 0), gone: true },
      { t: 'anchor', anchor: { id: 'door', name: 'Door', size: 0.1 }, gone: true },
      { t: 'camera', camera: { id: 'cam', name: 'Cam', hostId: c.myId } },
      { t: 'member', card: { ...card, rights: 'owner' } },
      { t: 'member', card: { ...card, rooms: ['kitchen', 'hall', 'study'] } },
      { t: 'revoke', memberId: b.myId, keep: [] },
      { t: 'retract', entryId: sEntry },
      { t: 'scan', mesh: null },
    ]
    for (const at of [early, A.clock.t + MIN]) {
      for (const body of bodies) {
        const e = await makeEntry(c.identity, a.id, at, 0, body)
        await a.ingest([e], c.myId)
        await a.ingest([e], b.myId)
        expect(refusedOn(a, e), body.t).toBeTruthy()
      }
    }
    expect(shot(a)).toBe(before)
    // A member may change a thing (the last change counts), but a change that claims an earlier date is an earlier change.
    const old = await makeEntry(b.identity, a.id, early, 0, { t: 'thing', thing: { id: keys.id, name: 'Renamed long ago', otherNames: [], ownerId: b.myId } })
    await a.ingest([old], b.myId)
    expect(a.view().things.find((t) => t.id === keys.id)).toMatchObject({ name: 'Keys', ownerId: a.myId })
    // A picture is named by the hash of its bytes: other bytes under that name are not taken.
    const photo = new Uint8Array(2000).fill(7)
    const withPhoto = await a.report({ thingId: keys.id, what: 'seen', place: place(2, 2), picture: photo })
    expect(await a.takePicture(withPhoto.picture!, new Uint8Array(2000).fill(8), 'image/jpeg')).toBe(false)
    expect(s.id).toBeTruthy()
  })

  it('a notice about my own thing cannot be used to take over the answer', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    const laptop = await a.putThing({ name: 'Laptop', ownerId: a.myId })
    await a.report({ thingId: laptop.id, what: 'left', place: place(11, 1) })
    await net.quiet()
    const stubBy = async (who: House, at: number): Promise<SignedStub> => {
      const e = await forge(who, at, { thingId: laptop.id, what: 'took' })
      return { stub: (await stubOf(e))!, ss: e.ss! }
    }
    // A guest who was never given the laptop says "somebody reported it where you may not look", dated next year.
    await a.takeStubs([await stubBy(c, T0 + 400 * DAY)], c.myId)
    expect(a.whereIs('laptop')).toMatchObject({ state: 'measured', room: { id: 'study' } })
    // A member may say so (there are rooms the owner of a thing cannot look into), but a date in the future does not
    // hold the answer for ever: the next report the owner can see takes its place.
    await a.takeStubs([await stubBy(b, T0 + 400 * DAY)], b.myId)
    expect(a.whereIs('laptop')).toMatchObject({ state: 'unknown', reason: 'not-allowed', who: { name: 'Beto' } })
    tick(HOUR, A, B, C)
    await a.report({ thingId: laptop.id, what: 'left', place: place(12, 2) })
    expect(a.whereIs('laptop')).toMatchObject({ state: 'measured', room: { id: 'study' }, who: { name: 'Ana' } })
    // And a true notice after that is still heard.
    tick(HOUR, A, B, C)
    await a.takeStubs([await stubBy(b, B.clock.t)], b.myId)
    expect(a.whereIs('laptop')).toMatchObject({ state: 'unknown', reason: 'not-allowed', who: { name: 'Beto' } })
  })
})

describe('2. a guest reports only what was opened to them', () => {
  it('a sighting for a thing or a room never opened to the guest is refused by every device, whoever passes it on', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    const laptop = await a.putThing({ name: 'Laptop', ownerId: a.myId })
    const keys = await a.putThing({ name: 'Keys' })
    await a.report({ thingId: laptop.id, what: 'left', place: place(11, 1) })
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    const at = T0 + 5 * MIN
    const bad = [
      await forge(c, at, { id: 'zz-guest', thingId: laptop.id, what: 'left', place: place(1, 11, 0.05) }), // the hall
      await forge(c, at + 1, { thingId: laptop.id, what: 'took' }), // a thing they were never shown
      await forge(c, at + 2, { thingId: laptop.id, place: place(11, 1) }), // the study
      await forge(c, at + 3, { thingId: keys.id, place: place(1, 1, 0.05, 'by-hand', 'study') }), // in the kitchen, named as the study
      await forge(c, at + 4, { thingId: keys.id, place: place(40, 40) }), // in no room at all
    ]
    for (const e of bad) {
      await a.ingest([e], c.myId)
      await b.ingest([e], a.myId)
      expect(refusedOn(a, e)).toMatch(/guest/)
    }
    await net.quiet()
    expect(a.whereIs('laptop')).toMatchObject({ state: 'measured', room: { id: 'study' }, who: { name: 'Ana' } })
    expect(b.whereIs('laptop')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    expect(b.whereIs('keys')).toMatchObject({ state: 'measured', who: { name: 'Ana' } })
    for (const e of bad) expect(b.view().sightings.some((x) => x.entryId === e.id)).toBe(false)
    // The guest's own device says so at once.
    await expect(c.report({ thingId: keys.id, what: 'left', place: place(1, 11) })).rejects.toThrow(/guest/)
    await expect(c.report({ thingId: laptop.id, what: 'took' })).rejects.toThrow()

    // What stays allowed: a thing in an opened room, and "I took it" for a thing an earlier report had shown them.
    tick(MIN, A, B, C)
    await c.report({ thingId: keys.id, what: 'seen', place: place(2, 2) })
    await c.report({ thingId: keys.id, what: 'took' })
    await net.quiet()
    for (const h of [a, b]) expect(h.whereIs('keys')).toMatchObject({ state: 'with-somebody', who: { name: 'Caro' } })
    // In words, through the agents' tools, in a room whose middle lies outside it (an L): the typed place is put inside.
    await a.putRoom({ id: 'nook', name: 'Nook', floor: [[30, 0], [36, 0], [36, 2], [32, 2], [32, 6], [30, 6]], level: 0, height: 2.5 })
    await a.setGuestRooms(c.myId, ['kitchen', 'nook'])
    await net.quiet()
    tick(MIN, A, B, C)
    expect(await toolsFor(c).reportSighting({ thingId: keys.id, what: 'left', roomId: 'nook' })).toMatchObject({ ok: true })
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ state: 'estimated', room: { id: 'nook' }, who: { name: 'Caro' }, notes: ['by-hand'] })
    await a.setGuestRooms(c.myId, ['kitchen'])
    await net.quiet()
    // A thing given to the guest may be reported wherever it is (their device does not even know the hall).
    await a.setMember(c.myId, { things: [laptop.id] })
    await net.quiet()
    tick(MIN, A, B, C)
    await c.report({ thingId: laptop.id, what: 'left', place: place(1, 11) })
    await net.quiet()
    expect(a.whereIs('laptop')).toMatchObject({ room: { id: 'hall' }, who: { name: 'Caro' } })
  })

  it('"I took it" by a guest is told only to those who may know the report that showed the guest the thing', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    // A room for Ana and the guest; Beto is not in it. Beto owns the ring.
    await a.putRoom(square('guestroom', 'Guest room', 20, 0, 4, [a.myId]))
    await a.setGuestRooms(c.myId, ['kitchen', 'guestroom'])
    const ring = await b.putThing({ name: 'Ring', ownerId: b.myId })
    await net.quiet()
    tick(MIN, A, B, C)
    await a.report({ thingId: ring.id, what: 'left', place: place(21, 1) })
    await net.quiet()
    tick(MIN, A, B, C)
    await c.report({ thingId: ring.id, what: 'took', note: 'from-the-guest-room' })
    await net.quiet()
    expect(a.whereIs('ring')).toMatchObject({ state: 'with-somebody', who: { name: 'Caro' } })
    // Beto gets the answer he would get if nothing had happened there, except that it is his ring: who and when, not where.
    expect(all(b)).not.toContain('from-the-guest-room')
    expect(b.whereIs('ring')).toMatchObject({ state: 'unknown', reason: 'not-allowed', notes: ['place-withheld'], who: { name: 'Caro' } })
    expect(JSON.stringify(a.whereIs('ring', b.myId))).toBe(JSON.stringify(b.whereIs('ring')))
  })

  it('an old date does not help: before the room was opened, after it was closed again, or after the access ended', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    const vase = await a.putThing({ name: 'Vase' })
    await a.report({ thingId: vase.id, what: 'left', place: place(1, 11) })
    await net.quiet()
    tick(HOUR, A, B, C)
    await a.setGuestRooms(c.myId, ['kitchen', 'hall'])
    await net.quiet()
    const open = A.clock.t
    tick(HOUR, A, B, C)
    const real = await c.report({ thingId: vase.id, what: 'seen', place: place(2, 12) })
    await net.quiet()
    tick(HOUR, A, B, C)
    await a.setGuestRooms(c.myId, ['kitchen'])
    await net.quiet()
    tick(HOUR, A, B, C)
    // Dated before the hall was opened to them.
    const before = await forge(c, T0 + 10 * MIN, { thingId: vase.id, place: place(3, 13) })
    // Dated inside the hour the hall was open, written after it was closed.
    const inside = await forge(c, open + 30 * MIN, { thingId: vase.id, what: 'took' })
    const inside2 = await forge(c, open + 31 * MIN, { thingId: vase.id, place: place(3, 13) })
    for (const h of [a, b]) {
      for (const e of [before, inside, inside2]) { await h.ingest([e], c.myId); await h.ingest([e], h === a ? b.myId : a.myId) }
      for (const e of [before, inside, inside2]) expect(refusedOn(h, e)).toBeTruthy()
      // What the owner had when closing the hall stays: it was true then.
      expect(h.trail(vase.id).map((x) => (x.kind === 'sighting' ? x.seen.sighting.id : ''))).toContain(real.id)
      expect(h.whereIs('vase')).toMatchObject({ state: 'measured', who: { name: 'Caro' }, last: { id: real.id } })
    }
    // The day the access ends: nothing the guest hands in is taken, whatever date it carries.
    tick(200 * DAY, A, B, C)
    const late = await forge(c, T0 + 20 * MIN, { thingId: vase.id, place: place(1, 1) })
    expect(await a.ingest([late], c.myId)).toEqual([])
    expect(await b.ingest([late], c.myId)).toEqual([])
  })
})

describe('3. what opens later arrives without a new connection', () => {
  it('a thing registered after the guest joined, a thing given later, a room opened later; and a room closed again', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    const mug = await a.putThing({ name: 'Mug' })
    await net.quiet()
    expect(all(c)).not.toContain('Mug')
    tick(MIN, A, B, C)
    await a.report({ thingId: mug.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    expect(c.whereIs('mug')).toMatchObject({ state: 'measured', room: { id: 'kitchen' } })
    // Through a third device too: Beto reports, Ana is away.
    const cup = await b.putThing({ name: 'Cup' })
    await net.quiet()
    net.setOnline('A', false)
    tick(MIN, A, B, C)
    await b.report({ thingId: cup.id, what: 'left', place: place(2, 2) })
    await net.quiet()
    expect(c.whereIs('cup')).toMatchObject({ state: 'measured', who: { name: 'Beto' } })
    net.setOnline('A', true)
    await net.quiet()

    // A thing given later: the guest learns of it, not of the room it lies in.
    const laptop = await a.putThing({ name: 'Laptop' })
    await a.report({ thingId: laptop.id, what: 'left', place: place(11, 1) })
    await net.quiet()
    expect(c.whereIs('laptop')).toMatchObject({ state: 'unknown', reason: 'no-such-thing' })
    await a.setMember(c.myId, { things: [laptop.id] })
    await net.quiet()
    expect(c.whereIs('laptop')).toMatchObject({ state: 'unknown', reason: 'never-seen' })

    // A room opened later, with what lies in it.
    const vase = await a.putThing({ name: 'Vase' })
    await a.report({ thingId: vase.id, what: 'left', place: place(1, 11) })
    await net.quiet()
    expect(c.whereIs('vase')).toMatchObject({ state: 'unknown', reason: 'no-such-thing' })
    await a.setGuestRooms(c.myId, ['kitchen', 'hall'])
    await net.quiet()
    expect(c.whereIs('vase')).toMatchObject({ state: 'measured', room: { id: 'hall' } })
    expect(c.view().house.rooms.map((r) => r.id).sort()).toEqual(['hall', 'kitchen'])

    // Closed again: the guest's app shows it no more and nothing new is sent. What was sent stays on the device.
    await a.setGuestRooms(c.myId, ['kitchen'])
    await net.quiet()
    expect(c.view().house.rooms.map((r) => r.id)).toEqual(['kitchen'])
    expect(c.whereIs('vase')).toMatchObject({ state: 'unknown', reason: 'no-such-thing' })
    expect(JSON.stringify(a.whereIs('vase', c.myId))).toBe(JSON.stringify(c.whereIs('vase')))
    tick(MIN, A, B, C)
    await a.report({ thingId: vase.id, what: 'left', place: place(3, 13), note: 'after-closing' })
    await net.quiet()
    expect(all(c)).not.toContain('after-closing')
    expect(all(c)).toContain('[1,0.8,11]')
    expect(b.whereIs('vase')).toMatchObject({ state: 'measured', last: { note: 'after-closing' } })
  })
})

describe('4. somebody who was removed, at the places the circle has left', () => {
  it('learns that a device is there, not whose; and after two weeks nobody is there', async () => {
    const { net, A, B, C, a, b, c } = await home3()
    const old = (await a.meetings())[0]!
    await a.revoke(c.myId)
    await net.quiet()
    expect((await a.meetings())[0]!.topic).not.toBe(old.topic)
    // A changed app on the removed device keeps knocking at the place it knows.
    const spy = net.device('C2').join(old.topic, old.password)
    const there = new Set<string>()
    const heard: Uint8Array[] = []
    const eph = await oneTimeKey('p256')
    spy.onMessage((_peer, data) => { heard.push(data) })
    spy.onPeer((peer, here) => {
      if (!here) return
      there.add(peer)
      spy.send(peer, new Uint8Array([0, ...utf8(JSON.stringify({ m: c.myId, e: eph.pub, n: 'bm9uY2U' }))]))
    })
    await net.quiet()
    // The honest limit: it sees that devices of the house are online (and, on a real network, their addresses).
    expect([...there].sort()).toEqual(['A', 'B'])
    // Not who they are, and nothing sealed comes back.
    expect(heard.length).toBeGreaterThan(0)
    for (const data of heard) {
      expect(data[0]).toBe(0)
      expect(JSON.parse(text(data.subarray(1)))).toMatchObject({ m: '' })
      expect(text(data)).not.toContain(a.myId)
      expect(text(data)).not.toContain(b.myId)
    }
    spy.leave()
    // Two weeks later no device of the house goes to that place any more.
    expect(await a.meetings()).toHaveLength(2)
    tick(OLD_PLACE_MS + HOUR, A, B, C)
    expect(await a.meetings()).toHaveLength(1)
    expect(await b.meetings()).toHaveLength(1)
  })
})

describe('5. one answer to "who can see this?"', () => {
  it('whoSees is the gate\'s own rule, guests included, and setGuestRooms is the one call that changes a guest\'s rooms', async () => {
    const { net, a, b, c } = await home3()
    const names = (h: House, target: Parameters<House['whoSees']>[0], asker?: string): string[] => h.whoSees(target, asker).map((m) => m.name).sort()
    await net.quiet()
    expect(names(a, { roomId: 'kitchen' })).toEqual(['Ana', 'Beto', 'Caro'])
    expect(names(a, { roomId: 'hall' })).toEqual(['Ana', 'Beto'])
    expect(names(a, { roomId: 'study' })).toEqual(['Ana'])
    // Everybody is told the same about a room they may know, and nothing about one they may not.
    for (const h of [b, c]) expect(names(h, { roomId: 'kitchen' })).toEqual(['Ana', 'Beto', 'Caro'])
    expect(names(c, { roomId: 'hall' })).toEqual([])
    expect(names(b, { roomId: 'study' })).toEqual([])
    expect(names(a, { roomId: 'study' }, b.myId)).toEqual([])

    // Naming a guest in a room's `onlyFor` alone opens nothing (that was the screen's mistake)...
    const hall = a.view().house.rooms.find((r) => r.id === 'hall')!
    await a.putRoom({ ...hall, onlyFor: [a.myId, b.myId, c.myId] })
    await net.quiet()
    expect(names(a, { roomId: 'hall' })).toEqual(['Ana', 'Beto'])
    expect(c.view().house.rooms.map((r) => r.id)).toEqual(['kitchen'])
    // ...setGuestRooms does both halves, also for a room kept for named people.
    await a.setGuestRooms(c.myId, ['kitchen', 'hall', 'study'])
    await net.quiet()
    for (const h of [a, c]) {
      expect(names(h, { roomId: 'hall' })).toEqual(['Ana', 'Beto', 'Caro'])
      expect(names(h, { roomId: 'study' })).toEqual(['Ana', 'Caro'])
    }
    expect(c.view().house.rooms.map((r) => r.id).sort()).toEqual(['hall', 'kitchen', 'study'])
    await a.setGuestRooms(c.myId, ['kitchen'])
    await net.quiet()
    expect(names(a, { roomId: 'hall' })).toEqual(['Ana', 'Beto'])
    expect(names(a, { roomId: 'study' })).toEqual(['Ana'])
    expect(names(c, { roomId: 'study' })).toEqual([])
    await expect(b.setGuestRooms(c.myId, [])).rejects.toThrow(/owner/)
    await expect(a.setGuestRooms(b.myId, ['kitchen'])).rejects.toThrow(/guest/)
    await expect(a.setGuestRooms(c.myId, ['cellar'])).rejects.toThrow(/no such room/)

    // A thing: who is told where it is now.
    const keys = await a.putThing({ name: 'Keys' })
    await net.quiet()
    expect(names(a, { thingId: keys.id })).toEqual(['Ana', 'Beto'])
    expect(names(c, { thingId: keys.id })).toEqual([])
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    for (const h of [a, b, c]) expect(names(h, { thingId: keys.id })).toEqual(['Ana', 'Beto', 'Caro'])
    await a.report({ thingId: keys.id, what: 'left', place: place(11, 1) })
    await net.quiet()
    expect(names(a, { thingId: keys.id })).toEqual(['Ana'])
    // Beto and Caro are told what their own devices know: the kitchen is the newest they have.
    expect(names(b, { thingId: keys.id })).toEqual(['Ana', 'Beto', 'Caro'])
    expect(names(a, { thingId: keys.id }, b.myId)).toEqual(names(b, { thingId: keys.id }))
  })
})

describe('6. the same attacks at random', () => {
  // A small generator with a seed, so a failure can be run again.
  const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  /** What a view says, without the times that depend on when an entry reached a device. */
  const told = (v: View): unknown => ({
    me: v.me?.id, rooms: v.house.rooms.map((r) => [r.id, r.onlyFor]).sort(), things: v.things.map((t) => [t.id, t.name, t.ownerId, !!t.retired]).sort(),
    sightings: v.sightings.map((s) => [s.entryId, s.retracted?.by ?? '', s.room?.id ?? '', s.by?.id ?? '', s.sighting.what]), members: v.members.map((m) => [m.id, m.rights]).sort(), seers: v.seers,
  })

  // More seeds for a long hunt: LS_SEEDS=200 npx vitest run src/circle/review.test.ts -t random
  const seeds = Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.LS_SEEDS ?? 12)
  const met = { refused: new Map<string, number>(), sharedIds: 0, leaning: 0, saidAgain: 0 }
  for (let seed = 1; seed <= seeds; seed++) {
    it(`five people, entries in any order, copied ids and old dates: every device ends with the same answers (seed ${seed})`, async () => {
      const rand = rng(seed * 7919)
      const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!
      const net = memoryNet()
      const devs = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => device(n, net)))
      const [A, B, C, D, E] = devs as [Device, Device, Device, Device, Device]
      const a = await A.home.createHouse({ name: 'Casa', me: { name: 'Ana', colour: '#c2410c' } })
      a.connect(A.transport, { confirmJoin: async () => true })
      await a.putRoom(square('kitchen', 'Kitchen', 0, 0))
      await a.putRoom(square('hall', 'Hall', 0, 10))
      const b = await bring(net, a, A, B, { name: 'Beto' })
      await a.putRoom(square('study', 'Study', 10, 0, 4, [a.myId, b.myId]))
      const things = [await a.putThing({ name: 'Keys' }), await a.putThing({ name: 'Laptop' }), await b.putThing({ name: 'Ring' }), await a.putThing({ name: 'Vase' })]
      const c = await bring(net, a, A, C, { name: 'Caro' }, { rights: 'guest', rooms: ['kitchen'] })
      const d = await bring(net, a, A, D, { name: 'Dora' })
      const e = await bring(net, a, A, E, { name: 'Emi' }, { rights: 'guest', rooms: ['kitchen', 'hall'], things: [things[0]!.id] })
      const houses = [a, b, c, d, e]
      const names = ['A', 'B', 'C', 'D', 'E']
      // The study is known to Ana and Beto only. A place inside a room the reporter's own device does not know is the
      // one case the gate cannot judge (README, "What leaks", 9), so nobody else reports there in this test.
      const open = [place(1, 1), place(2, 3), place(1, 11), place(3, 12), place(40, 40), undefined]
      const spotsFor = (h: House) => (h === a || h === b ? [...open, place(11, 1), place(12, 3)] : open)
      // For the same reason an entry about the study is handed only to those two devices: its author showing it to
      // somebody else is a person telling a secret, not a fault of the log.
      const mayHold = (entry: Entry): House[] => { const at = entry.b.t === 'sighting' ? entry.b.sighting.place?.at : undefined; return at && at[0] >= 10 && at[0] < 14 ? [a, b] : houses }
      const forged: Entry[] = []
      const sightingIds = (): string[] => a.view().sightings.map((s) => s.sighting.id)
      await net.quiet()

      for (let step = 0; step < 36; step++) {
        const h = pick(houses)
        const thing = pick(things)
        const roll = rand()
        try {
          if (roll < 0.25) {
            const spot = pick(spotsFor(h))
            await h.report({ thingId: thing.id, what: spot ? pick(['seen', 'left'] as const) : 'took', ...(spot ? { place: spot } : {}) })
          } else if (roll < 0.6) {
            // Signed by anybody, dated anywhere, with an id that may be somebody else's, handed to any devices in any order.
            const at = rand() < 0.5 ? T0 + Math.floor(rand() * (A.clock.t - T0 + 1)) : A.clock.t + Math.floor(rand() * 3 * HOUR)
            const spot = pick(spotsFor(h))
            const ids = sightingIds()
            const entry = await forge(h, at, { thingId: thing.id, what: pick(['seen', 'left', 'took'] as const), ...(spot ? { place: spot } : {}), ...(ids.length && rand() < 0.6 ? { id: pick(ids) } : {}) },
              rand() < 0.5 ? 0 : h.state.maxEff)
            forged.push(entry)
            for (let n = 1 + Math.floor(rand() * 3); n > 0; n--) await pick(mayHold(entry)).ingest([entry], rand() < 0.5 ? h.myId : pick(houses).myId)
          } else if (roll < 0.68) {
            const body: Body = { t: 'thing', thing: { id: thing.id, name: 'Changed by ' + h.myId.slice(0, 4), otherNames: [] } }
            const entry = await makeEntry(h.identity, a.id, rand() < 0.5 ? T0 + MIN : A.clock.t, 0, body)
            await pick(houses).ingest([entry], h.myId)
          } else if (roll < 0.78) {
            const mine = h.view().sightings
            if (mine.length && rand() < 0.5) await h.correct(pick(mine).entryId)
            else if (mine.length) {
              // A withdrawal of somebody else's report, written past the device's own check and dated anywhere.
              const entry = await makeEntry(h.identity, a.id, rand() < 0.5 ? T0 + MIN : A.clock.t, rand() < 0.5 ? 0 : h.state.maxEff, { t: 'retract', entryId: pick(a.view().sightings).entryId })
              await pick(houses).ingest([entry], h.myId)
            }
          } else if (roll < 0.88) {
            const who = pick(['B', 'C', 'D', 'E'])
            net.setOnline(who, rand() < 0.5)
          } else if (roll < 0.95) {
            await a.setGuestRooms(pick([c, e]).myId, [['kitchen'], ['kitchen', 'hall'], ['hall'], []][Math.floor(rand() * 4)]!)
          } else if (forged.length) {
            // An old forged entry turns up again somewhere else.
            const entry = pick(forged)
            await pick(mayHold(entry)).ingest([entry], pick(houses).myId)
          }
        } catch { /* a refusal is an answer too */ }
        tick(1 + Math.floor(rand() * 20 * MIN), ...devs)
        if (rand() < 0.3) await net.quiet()
      }
      for (const n of names) net.setOnline(n, true)
      await net.quiet()
      tick(MIN, ...devs)
      await net.quiet()

      // Whatever a device would give somebody, that somebody has.
      for (const x of houses) for (const y of houses) {
        if (x === y) continue
        const missing = x.rowsFor(y.myId).filter((r: Row) => !y.hasRow(r.id))
        expect(missing.map((r) => r.e.b.t + ' by ' + names[houses.findIndex((z) => z.myId === r.e.a)] + ' from ' + names[houses.indexOf(x)] + ' to ' + names[houses.indexOf(y)])).toEqual([])
      }
      // Ana and Beto may know every room: asked "as" anybody, their devices say what that person's own device says.
      const why = (x: House, y: House): string => {
        const mine = new Set(x.view(y.myId).sightings.map((s) => s.entryId)), theirs = new Set(y.view().sightings.map((s) => s.entryId))
        const odd = [...new Set([...mine, ...theirs])].filter((id) => mine.has(id) !== theirs.has(id))
        return `${names[houses.indexOf(x)]} as ${names[houses.indexOf(y)]}: ` + odd.map((id) => {
          const row = x.getRow(id) ?? y.getRow(id)!
          const s = (row.e.b as { sighting: Sighting }).sighting
          return `${mine.has(id) ? 'only the asked device' : 'only their own device'} shows ${s.what} of ${things.findIndex((t) => t.id === s.thingId)} at ${JSON.stringify(s.place?.at)} by ${names[houses.findIndex((z) => z.myId === row.e.a)]}` +
            ` (asked device: ${x.hasRow(id) ? x.state.refused.get(id) ?? 'accepted' : 'not there'}; own device: ${y.hasRow(id) ? y.state.refused.get(id) ?? 'accepted' : 'not there'})`
        }).join('; ')
      }
      for (const x of [a, b]) for (const y of houses) expect(told(x.view(y.myId)), why(x, y)).toEqual(told(y.view()))
      for (const reason of a.state.refused.values()) met.refused.set(reason, (met.refused.get(reason) ?? 0) + 1)
      const authors = new Map<string, Set<string>>()
      for (const r of a.state.sightings) {
        authors.set(r.s.id, (authors.get(r.s.id) ?? new Set()).add(r.e.a))
        if (r.via) met.leaning++
        if (r.retracted?.why === 'reported again') met.saidAgain++
      }
      for (const who of authors.values()) if (who.size > 1) met.sharedIds++
      // No device holds two live sightings with the same id by the same person, and none by somebody it does not name.
      for (const x of houses) {
        const seen = new Set<string>()
        for (const r of x.state.sightings) {
          if (!r.retracted) { expect(seen.has(r.e.a + r.s.id)).toBe(false); seen.add(r.e.a + r.s.id) }
          expect(r.s.by.id).toBe(r.e.a)
        }
      }
    }, 120_000)
  }

  it('and those runs did meet the cases they are for', () => {
    const reasons = [...met.refused.keys()].join(' | ')
    expect(reasons).toMatch(/a guest reports only/)
    expect(reasons).toMatch(/closed to this guest/)
    expect(reasons).toMatch(/only the reporter or an owner/)
    expect(met.sharedIds).toBeGreaterThan(0)
    expect(met.leaning).toBeGreaterThan(0)
    expect(met.saidAgain).toBeGreaterThan(0)
  })
})

describe('7. a house stored before these rules', () => {
  it('opens, keeps every entry, and applies the rules to what it holds', async () => {
    const { net, A, a, c } = await home3()
    const laptop = await a.putThing({ name: 'Laptop' })
    const mine = await a.report({ thingId: laptop.id, what: 'left', place: place(11, 1) })
    await net.quiet()
    // What an older version let in: a guest's sighting in the hall, and one that copies the owner's id.
    const inHall = await forge(c, T0 + 5 * MIN, { thingId: laptop.id, place: place(1, 11) })
    const copy = await forge(c, T0, { id: mine.id, thingId: laptop.id, place: place(1, 1) }, a.state.members.get(c.myId)!.versions[0]!.eff)
    const store = A.home.store
    await store.addEntries(a.id, [inHall, copy].map((e) => ({ id: e.id, e, rx: T0 + 10 * MIN })))
    // As it lay on the disk then: old meeting places without the day they were left, and no such key at all.
    await store.set(a.id, 'oldSecrets', [await store.get<string>(a.id, 'secret')])
    a.stopAll()
    const again = await openHome({ store, now: () => A.clock.t })
    const h = await again.open(a.id)
    expect([...h.allRows()].length).toBe([...a.allRows()].length + 2)
    expect(h.member).toMatchObject({ name: 'Ana', rights: 'owner' })
    expect(h.whereIs('laptop')).toMatchObject({ state: 'measured', room: { id: 'study' }, last: { id: mine.id } })
    expect(refusedOn(h, inHall)).toMatch(/guest/)
    expect(h.trail(laptop.id)).toHaveLength(2)
    expect(await h.meetings()).toHaveLength(2)
    expect(await store.get<number[]>(a.id, 'oldSince')).toEqual([A.clock.t])
  })
})
