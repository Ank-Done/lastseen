import { describe, expect, it } from 'vitest'
import type { HouseTools } from '../agent/house-tools'
import { BadFile, StoreFull, random } from '../store'
import { makeEntry } from './entries'
import type { Body } from './entries'
import type { House, JoinAsk } from './house'
import type { Session } from './sync'
import type { Device } from './testkit'
import { DAY, HOUR, MIN, T0, bring, device, place, square } from './testkit'
import { floorOf } from '../see/place'
import { toolsFor } from './tools'
import { memoryNet } from './transport'

const latin = (b: Uint8Array): string => new TextDecoder('latin1').decode(b)
const ids = (h: House): string[] => [...h.allRows()].map((r) => r.id).sort()
/** What `from` holds that `to` may have: the study is Ana's alone, so her log is longer than the others'. */
const idsFor = (from: House, to: House): string[] => from.rowsFor(to.myId).map((r) => r.id).sort()
const tick = (ms: number, ...ds: Device[]): void => { for (const d of ds) d.clock.t += ms }

/** Ana's house with a kitchen for everybody and a study only for Ana; Beto joins as a member. */
async function home2() {
  const net = memoryNet()
  const A = await device('A', net), B = await device('B', net)
  const a = await A.home.createHouse({ name: 'Casa Azul', me: { name: 'Ana', colour: '#c2410c' } })
  const asks: JoinAsk[] = []
  const sA: Session = a.connect(A.transport, { confirmJoin: async (ask) => { asks.push(ask); return true } })
  await a.putRoom(square('kitchen', 'Kitchen', 0, 0))
  await a.putRoom(square('study', 'Study', 10, 0, 4, [a.myId]))
  const b = await bring(net, a, A, B, { name: 'Beto' })
  return { net, A, B, a, b, asks, sA }
}

describe('two devices', () => {
  it('join by invitation with a code both sides see, then sightings and pictures travel both ways', async () => {
    const { net, a, b, asks, A, B } = await home2()
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ name: 'Beto', rights: 'member' })
    expect(asks[0]!.code).toMatch(/^\d{3} \d{3}$/)
    expect(b.joinCode).toBe(asks[0]!.code)
    expect(b.member).toMatchObject({ name: 'Beto', rights: 'member' })
    expect(b.name).toBe('Casa Azul')
    expect(a.members().map((m) => m.name).sort()).toEqual(['Ana', 'Beto'])

    const keys = await a.putThing({ name: 'Llaves de casa', otherNames: ['house keys'], ownerId: a.myId })
    const photo = random(60_000)
    const photo2 = new Uint8Array(130_000)
    photo2.set(photo); photo2.set(photo, 60_000)
    tick(MIN, A, B)
    const s = await a.report({ thingId: keys.id, what: 'left', place: place(1, 1, 0.2), picture: photo2 })
    await net.quiet()
    tick(5 * MIN, A, B)
    const told = b.whereIs('where are the keys?')
    expect(told).toMatchObject({ state: 'measured', room: { id: 'kitchen' }, who: { name: 'Ana' }, ageMs: 5 * MIN, notes: [] })
    const pic = await b.picture(s.picture!)
    expect(pic?.size).toBe(130_000)

    await b.report({ thingId: keys.id, what: 'took' })
    await net.quiet()
    expect(a.whereIs('mis llaves')).toMatchObject({ state: 'with-somebody', who: { name: 'Beto' } })
    expect(a.whoHadItLast(keys.id)).toMatchObject({ state: 'known', holder: { name: 'Beto' }, basis: 'took' })
    expect(idsFor(a, b)).toEqual(ids(b))
    expect(ids(a)).toHaveLength(ids(b).length + 1)
  })

  it('a correction adds entries and removes none', async () => {
    const { net, a, b } = await home2()
    const keys = await a.putThing({ name: 'Keys' })
    await net.quiet()
    const wrong = await b.report({ thingId: keys.id, what: 'seen', place: place(3, 3) })
    await net.quiet()
    const before = ids(a)
    const right = await b.correct(wrong.id, { what: 'seen', place: place(1, 2) }, 'wrong shelf')
    await net.quiet()
    expect(ids(a)).toHaveLength(before.length + 2)
    expect(ids(a)).toEqual(expect.arrayContaining(before))
    expect(a.whereIs('keys')).toMatchObject({ last: { id: right!.id } })
    const t = a.trail(keys.id)
    expect(t).toHaveLength(2)
    expect(t[1]).toMatchObject({ kind: 'sighting', seen: { retracted: { by: b.myId, why: 'wrong shelf' } } })
    // Somebody else's sighting can be withdrawn by an owner, not by another member.
    const anas = await a.report({ thingId: keys.id, what: 'seen', place: place(2, 2) })
    await net.quiet()
    await expect(b.correct(anas.id)).rejects.toThrow(/reporter or an owner/)
  })

  it('nothing readable crosses the network', async () => {
    const { net, a, b } = await home2()
    const t = await a.putThing({ name: 'Pasaporte-de-prueba', otherNames: [] })
    await net.quiet()
    await b.report({ thingId: t.id, what: 'seen', place: place(1, 1), note: 'nota-secreta-123' })
    await net.quiet()
    expect(net.log.length).toBeGreaterThan(8)
    for (const m of net.log) {
      const s = latin(m.data)
      expect(s).not.toContain('Pasaporte')
      expect(s).not.toContain('nota-secreta')
      expect(s).not.toContain('Casa Azul')
      expect(s).not.toContain('Beto')
    }
    expect(net.log.every((m) => /^[cj][A-Za-z0-9_-]{30}$/.test(m.topic))).toBe(true)
  })
})

describe('the gate: private rooms, guests, access with an end', () => {
  it('what happens in a private room is not sent to those outside it, and they get the same answer as if it never happened', async () => {
    const { net, a, b, A, B } = await home2()
    const passport = await a.putThing({ name: 'Passport', ownerId: a.myId })
    const ring = await a.putThing({ name: 'Ring', ownerId: a.myId })
    await a.putAnchor({ id: 'an-study', name: 'Study door', size: 0.12, pose: { pos: [11, 1, 1], rot: [0, 0, 0, 1] } })
    await a.report({ thingId: passport.id, what: 'left', place: place(1, 1) })
    tick(10 * MIN, A, B)
    const hidden = await a.report({ thingId: passport.id, what: 'left', place: place(11, 1), picture: random(500), note: 'in the drawer' })
    await a.report({ thingId: ring.id, what: 'left', place: place(12, 2) })
    await net.quiet()
    tick(MIN, A, B)

    // Ana knows.
    expect(a.whereIs('passport')).toMatchObject({ state: 'measured', room: { id: 'study' }, ageMs: MIN })
    // Beto's device never received the entries, the picture or the anchor.
    const rows = [...b.allRows()].map((r) => JSON.stringify(r.e))
    expect(rows.some((r) => r.includes(hidden.id) || r.includes('in the drawer') || r.includes('an-study'))).toBe(false)
    expect(rows.some((r) => r.includes('"study"'))).toBe(false)
    expect(await b.picture(hidden.picture!)).toBeUndefined()
    expect(await a.picture(hidden.picture!, b.myId)).toBeUndefined()
    // Beto is told the older place, with its true age; nothing says that something newer exists.
    const told = b.whereIs('passport')
    expect(told).toMatchObject({ state: 'measured', room: { id: 'kitchen' }, ageMs: 11 * MIN, notes: [] })
    expect(b.whereIs('ring')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    expect(b.whoHadItLast(ring.id)).toEqual({ state: 'unknown', reason: 'never-seen' })
    // Asking Ana's device "as Beto" gives exactly what Beto's own device says.
    expect(JSON.stringify(a.whereIs('passport', b.myId))).toBe(JSON.stringify(told))
    expect(JSON.stringify(a.view(b.myId).house)).toBe(JSON.stringify(b.view().house))
    expect(b.view().house.rooms.map((r) => r.id)).toEqual(['kitchen'])
    expect(b.view().someRoomsClosed).toBe(false)
    // No hidden watchers: who can see a room is open to those who can see it, and only to them.
    expect(a.whoCanSee('study').map((m) => m.name)).toEqual(['Ana'])
    expect(a.whoCanSee('study', b.myId)).toEqual([])
    expect(b.whoCanSee('kitchen').map((m) => m.name).sort()).toEqual(['Ana', 'Beto'])
  })

  it('the owner of a thing learns who reported it and when, never where', async () => {
    const { net, a, b } = await home2()
    const wallet = await a.putThing({ name: 'Cartera', ownerId: b.myId })
    await net.quiet()
    await b.report({ thingId: wallet.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    const hidden = await a.report({ thingId: wallet.id, what: 'took', place: place(11, 1), note: 'top shelf' })
    await net.quiet()
    const told = b.whereIs('mi cartera')
    expect(told).toMatchObject({ state: 'unknown', reason: 'not-allowed', who: { name: 'Ana' }, notes: ['place-withheld'], withheld: { what: 'took' } })
    expect(JSON.stringify(told)).not.toContain('top shelf')
    expect(JSON.stringify([...b.allRows()])).not.toContain(hidden.id)
    expect(b.whoHadItLast(wallet.id)).toMatchObject({ state: 'known', holder: { name: 'Ana' }, basis: 'took' })
    expect(JSON.stringify(a.whereIs('cartera', b.myId))).toBe(JSON.stringify(told))
    // Once Beto can see something newer, the notice is gone.
    await a.report({ thingId: wallet.id, what: 'left', place: place(2, 2) })
    await net.quiet()
    expect(b.whereIs('mi cartera')).toMatchObject({ state: 'measured', room: { id: 'kitchen' } })
  })

  it('a sighting keeps the audience it was made for when a room opens or closes later', async () => {
    const { net, a, b } = await home2()
    const ring = await a.putThing({ name: 'Ring' })
    await a.report({ thingId: ring.id, what: 'left', place: place(12, 2) })
    await a.putRoom(square('study', 'Study', 10, 0, 4, [a.myId, b.myId]))
    await net.quiet()
    expect(b.view().house.rooms.map((r) => r.id).sort()).toEqual(['kitchen', 'study'])
    expect(b.whereIs('ring')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    await a.report({ thingId: ring.id, what: 'seen', place: place(12.5, 2) })
    await net.quiet()
    expect(b.whereIs('ring')).toMatchObject({ state: 'measured', room: { id: 'study' } })
    // The kitchen closes: what Beto was told before stays told, later reports there are not sent, and he knows the room closed.
    const cup = await a.putThing({ name: 'Cup' })
    await a.report({ thingId: cup.id, what: 'left', place: place(1, 1) })
    await a.putRoom(square('kitchen', 'Kitchen', 0, 0, 4, [a.myId]))
    await a.report({ thingId: cup.id, what: 'left', place: place(3, 3) })
    await net.quiet()
    expect(b.whereIs('cup')).toMatchObject({ last: { place: { at: [1, 0.8, 1] } } })
    expect(b.view().house.rooms.map((r) => r.id)).toEqual(['study'])
    expect(b.view().someRoomsClosed).toBe(true)
  })

  it('a member of a private room does not pass it on to a member who is not', async () => {
    const { net, a, b, A } = await home2()
    const C = await device('C', net)
    const c = await bring(net, a, A, C, { name: 'Caro' })
    const ring = await a.putThing({ name: 'Ring' })
    await a.putRoom(square('study', 'Study', 10, 0, 4, [a.myId, b.myId]))
    await net.quiet()
    net.setOnline('C', false)
    await a.report({ thingId: ring.id, what: 'left', place: place(12, 2), note: 'for-two-only' })
    await net.quiet()
    net.setOnline('A', false)
    net.setOnline('C', true)
    await net.quiet()
    expect(b.whereIs('ring')).toMatchObject({ state: 'measured', room: { id: 'study' } })
    expect(c.whereIs('ring')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    expect(JSON.stringify([...c.allRows()])).not.toContain('for-two-only')
    expect(c.view().house.rooms.map((r) => r.id)).toEqual(['kitchen'])
    expect(JSON.stringify(b.whereIs('ring', c.myId))).toBe(JSON.stringify(c.whereIs('ring')))
    // Something Caro reports in the kitchen still reaches both.
    C.clock.t += MIN
    await c.report({ thingId: ring.id, what: 'seen', place: place(1, 1) })
    await net.quiet()
    expect(b.whereIs('ring')).toMatchObject({ room: { id: 'kitchen' }, who: { name: 'Caro' } })
  })

  it('a guest sees the rooms and things they were given, until the day it ends', async () => {
    const { net, a, A, B } = await home2()
    const C = await device('C', net)
    const keys = await a.putThing({ name: 'Keys' })
    const laptop = await a.putThing({ name: 'Laptop' })
    await a.putRoom(square('hall', 'Hall', 0, 10))
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await a.report({ thingId: laptop.id, what: 'left', place: place(1, 11) })
    const c = await bring(net, a, A, C, { name: 'Caro' }, { rights: 'guest', rooms: ['kitchen'], until: T0 + 2 * DAY })
    expect(c.member).toMatchObject({ rights: 'guest', until: T0 + 2 * DAY })
    expect(c.view().house.rooms.map((r) => r.id)).toEqual(['kitchen'])
    expect(c.whereIs('keys')).toMatchObject({ state: 'measured' })
    expect(c.whereIs('laptop')).toMatchObject({ state: 'unknown', reason: 'no-such-thing' })
    expect(JSON.stringify([...c.allRows()])).not.toContain('Laptop')
    // A guest may report; a guest may not register things or draw rooms.
    await c.report({ thingId: keys.id, what: 'took' })
    await expect(c.putThing({ name: 'Mine' })).rejects.toThrow(/guest/)
    await expect(c.putRoom(square('x', 'X', 50, 50))).rejects.toThrow()
    await expect(c.invite({ rights: 'member' })).rejects.toThrow(/owner/)
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ state: 'with-somebody', who: { name: 'Caro' } })
    // The owner opens another room to the guest: what is there becomes visible.
    await a.setMember(c.myId, { rooms: ['kitchen', 'hall'] })
    await net.quiet()
    expect(c.whereIs('laptop')).toMatchObject({ state: 'measured', room: { id: 'hall' } })
    // The day comes.
    tick(2 * DAY + MIN, A, B, C)
    await a.report({ thingId: laptop.id, what: 'left', place: place(2, 12) })
    await net.quiet()
    expect(c.member).toBeUndefined()
    expect(c.whereIs('keys')).toMatchObject({ state: 'unknown', reason: 'not-allowed' })
    expect(c.view().things).toEqual([])
    expect(a.rowsFor(c.myId)).toEqual([])
    expect(JSON.stringify([...c.allRows()])).not.toContain('[2,0.8,12]')
    await expect(c.report({ thingId: keys.id, what: 'seen' })).rejects.toThrow(/no longer/)
    expect(a.members().map((m) => m.name).sort()).toEqual(['Ana', 'Beto'])
  })

  it('there is no kind of entry for where a person is, and one made up is not kept', async () => {
    const { a, b } = await home2()
    const made = await makeEntry(b.identity, a.id, T0, 0, { t: 'position', memberId: b.myId, at: [1, 1, 1] } as unknown as Body)
    expect(await a.ingest([made], b.myId)).toEqual([])
    expect(a.hasRow(made.id)).toBe(false)
  })
})

describe('three devices, clocks that differ, going offline', () => {
  async function home3() {
    const h = await home2()
    const C = await device('C', h.net)
    const c = await bring(h.net, h.a, h.A, C, { name: 'Caro' })
    const keys = await h.a.putThing({ name: 'Keys' })
    await h.net.quiet()
    return { ...h, C, c, keys }
  }
  const same = (text: string, ...hs: House[]): void => {
    const [first, ...rest] = hs.map((h) => { const t = h.whereIs(text); return JSON.stringify({ state: t.state, last: 'last' in t ? t.last.id : null, who: t.who?.name }) })
    for (const r of rest) expect(r).toBe(first)
  }

  it('entries written while offline arrive later and nothing is lost', async () => {
    const { net, a, b, c, A, B, C, keys } = await home3()
    net.setOnline('C', false)
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    tick(MIN, A, B, C)
    await c.report({ thingId: keys.id, what: 'seen', place: place(2, 2), note: 'written offline' })
    tick(MIN, A, B, C)
    await b.report({ thingId: keys.id, what: 'took' })
    await net.quiet()
    expect(idsFor(a, b)).toEqual(ids(b))
    expect(ids(c)).not.toEqual(ids(b))
    expect(c.whereIs('keys')).toMatchObject({ state: 'measured', who: { name: 'Caro' } })
    net.setOnline('C', true)
    await net.quiet()
    expect(ids(c)).toEqual(idsFor(a, c))
    expect(ids(c)).toEqual(ids(b))
    expect(a.trail(keys.id)).toHaveLength(3)
    same('keys', a, b, c)
    expect(c.whereIs('keys')).toMatchObject({ state: 'with-somebody', who: { name: 'Beto' } })
  })

  it('entries reach a device through a third one, still signed by their author', async () => {
    const { net, a, b, c, keys } = await home3()
    net.setOnline('A', false)
    await b.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    expect(c.whereIs('keys')).toMatchObject({ state: 'measured', who: { name: 'Beto' } })
    net.setOnline('B', false)
    net.setOnline('A', true)
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ state: 'measured', who: { name: 'Beto' } })
    expect(idsFor(a, c)).toEqual(ids(c))
  })

  it('a clock that is an hour slow cannot put an answer before its question', async () => {
    const { net, a, b, c, B, keys } = await home3()
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    B.clock.t -= HOUR
    await b.report({ thingId: keys.id, what: 'took' })
    await net.quiet()
    for (const h of [a, b, c]) expect(h.whereIs('keys')).toMatchObject({ state: 'with-somebody', who: { name: 'Beto' } })
    expect(a.whereIs('keys').notes).toContain('clock-doubt')
    expect(a.whereIs('keys')).toMatchObject({ ageMs: 0 })
    same('keys', a, b, c)
  })

  it('a clock two days fast does not own the future', async () => {
    const { net, a, b, c, A, B, C, keys } = await home3()
    C.clock.t += 2 * DAY
    await c.report({ thingId: keys.id, what: 'left', place: place(2, 2) })
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ state: 'estimated', who: { name: 'Caro' }, notes: ['clock-doubt'], ageMs: 0 })
    tick(10 * MIN, A, B, C)
    const later = await a.report({ thingId: keys.id, what: 'left', place: place(3, 3) })
    await net.quiet()
    for (const h of [a, b, c]) expect(h.whereIs('keys')).toMatchObject({ last: { id: later.id }, who: { name: 'Ana' } })
    expect(a.whereIs('keys')).toMatchObject({ state: 'measured', ageMs: 0 })
    tick(HOUR, A, B, C)
    expect(b.whereIs('keys')).toMatchObject({ state: 'measured', ageMs: HOUR })
    expect(a.trail(keys.id).map((s) => (s.kind === 'sighting' ? s.seen.by?.name : ''))).toEqual(['Ana', 'Caro'])
  })

  it('a photo from yesterday reported today does not beat this morning', async () => {
    const { net, a, b, A, B, C, keys } = await home3()
    tick(DAY, A, B, C)
    const morning = await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    tick(HOUR, A, B, C)
    await b.report({ thingId: keys.id, what: 'seen', place: place(3, 3), at: B.clock.t - 20 * HOUR })
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ last: { id: morning.id }, ageMs: HOUR })
    expect(a.trail(keys.id).map((s) => s.ageMs)).toEqual([HOUR, 20 * HOUR])
  })

  it('taking access away: new secret, nothing more is sent, and what was received stays received', async () => {
    const { net, a, b, c, keys } = await home3()
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1) })
    await net.quiet()
    let told = 0
    c.on('revoked', () => { told++ })
    const before = (await a.meetings())[0]!.topic
    await a.revoke(c.myId)
    await net.quiet()
    expect(told).toBe(1)
    expect(c.member).toBeUndefined()
    expect(a.members().map((m) => m.name).sort()).toEqual(['Ana', 'Beto'])
    expect(b.members().map((m) => m.name).sort()).toEqual(['Ana', 'Beto'])
    // The circle moved; the removed device does not know where to.
    const now = (await a.meetings())[0]!.topic
    expect(now).not.toBe(before)
    expect((await b.meetings())[0]!.topic).toBe(now)
    expect((await c.meetings())[0]!.topic).toBe(before)
    // Honest part: the copy on the removed device is still there. The app there stops showing it; a changed app would not.
    expect([...c.allRows()].length).toBeGreaterThan(5)
    expect(c.whereIs('keys')).toMatchObject({ state: 'unknown', reason: 'not-allowed' })
    // From now on nothing reaches it.
    const after = await a.report({ thingId: keys.id, what: 'left', place: place(3, 3), note: 'after-the-revoke' })
    await net.quiet()
    expect(b.whereIs('keys')).toMatchObject({ last: { id: after.id } })
    expect(JSON.stringify([...c.allRows()])).not.toContain('after-the-revoke')
    // It cannot write, and what it signs anyway is not accepted, also when somebody else passes it on.
    await expect(c.report({ thingId: keys.id, what: 'took' })).rejects.toThrow(/no longer/)
    const forged = await makeEntry(c.identity, a.id, T0 + HOUR, 0, { t: 'sighting', sighting: { id: 'forged', thingId: keys.id, at: T0 + HOUR, by: { kind: 'member', id: c.myId }, what: 'took' } })
    expect(await b.ingest([forged], c.myId)).toEqual([])
    await b.ingest([forged], a.myId)
    expect(b.whereIs('keys')).toMatchObject({ last: { id: after.id } })
    expect(b.trail(keys.id).some((s) => s.kind === 'sighting' && s.seen.sighting.id === 'forged')).toBe(false)
    // Nor can it admit somebody with an old date.
    const fake = await makeEntry(c.identity, a.id, T0 - DAY, 0, { t: 'revoke', memberId: b.myId, keep: [] })
    await b.ingest([fake], a.myId)
    expect(b.member).toBeDefined()
    // A removed member cannot be let in again under the same keys; they need a new invitation.
    await expect(a.setMember(c.myId, { rights: 'member' })).rejects.toThrow()
  })

  it('a member who was away during the change of secret finds the circle again; the removed one does not', async () => {
    const { net, a, b, c, keys } = await home3()
    net.setOnline('B', false)
    await a.revoke(c.myId)
    await a.report({ thingId: keys.id, what: 'left', place: place(3, 3), note: 'after-the-revoke' })
    await net.quiet()
    expect(b.whereIs('keys')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    net.setOnline('B', true)
    await net.quiet()
    expect(b.whereIs('keys')).toMatchObject({ state: 'measured' })
    expect((await b.meetings())[0]!.topic).toBe((await a.meetings())[0]!.topic)
    expect(b.members().map((m) => m.name).sort()).toEqual(['Ana', 'Beto'])
    expect(JSON.stringify([...c.allRows()])).not.toContain('after-the-revoke')
    await b.report({ thingId: keys.id, what: 'took' })
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ state: 'with-somebody', who: { name: 'Beto' } })
    expect(JSON.stringify([...c.allRows()])).not.toContain('"took"')
  })

  it('a member can leave; only an owner removes others; the last owner stays', async () => {
    const { net, a, b, c } = await home3()
    await expect(b.revoke(c.myId)).rejects.toThrow(/owner/)
    await expect(a.leave()).rejects.toThrow(/needs an owner/)
    await b.leave()
    await net.quiet()
    expect(a.members().map((m) => m.name).sort()).toEqual(['Ana', 'Caro'])
    expect(b.member).toBeUndefined()
  })
})

describe('invitations', () => {
  it('an invitation works once, ends, and needs the owner to say yes', async () => {
    const net = memoryNet()
    const A = await device('A', net), B = await device('B', net), C = await device('C', net)
    const a = await A.home.createHouse({ name: 'Home', me: { name: 'Ana', colour: '#000' } })
    let yes = false
    a.connect(A.transport, { confirmJoin: async () => yes })
    const inv = await a.invite({ rights: 'member', validMs: HOUR }, 'https://example.invalid/')
    expect(inv.link).toMatch(/^https:\/\/example\.invalid\/#join=LS1J:/)
    expect(inv.link).toContain(inv.code)
    expect(inv.expires).toBe(T0 + HOUR)
    await net.quiet()
    await expect(B.home.join(inv.link, { name: 'Beto', colour: '#00f' }, B.transport, { waitMs: 150 })).rejects.toThrow(/nobody answered/)
    expect(await B.home.houses()).toEqual([])
    yes = true
    let shown = ''
    const b = await B.home.join(inv.code, { name: 'Beto', colour: '#00f' }, B.transport, { waitMs: 3000, onCode: (c) => { shown = c } })
    expect(shown).toBe(b.joinCode)
    expect((await B.home.houses())[0]).toMatchObject({ name: 'Home', me: { name: 'Beto' } })
    await net.quiet()
    await expect(C.home.join(inv.link, { name: 'Eve', colour: '#f00' }, C.transport, { waitMs: 150 })).rejects.toThrow(/nobody answered/)
    expect(a.members()).toHaveLength(2)
    C.clock.t += 2 * HOUR
    await expect(C.home.join(inv.link, { name: 'Eve', colour: '#f00' }, C.transport, { waitMs: 150 })).rejects.toThrow(/no longer valid/)
    await expect(C.home.join('https://example.invalid/#nothing', { name: 'Eve', colour: '#f00' }, C.transport)).rejects.toThrow(/not an invitation/)
  })
})

describe('files: the way that always works', () => {
  it('a file for one member carries what that member may see, opens only on their device, and merges', async () => {
    const { net, a, b, A, B } = await home2()
    const C = await device('C', net)
    const c = await bring(net, a, A, C, { name: 'Caro' })
    a.stopAll(); b.stopAll(); c.stopAll()
    const keys = await a.putThing({ name: 'Keys' })
    const s1 = await a.report({ thingId: keys.id, what: 'left', place: place(1, 1), picture: random(3000) })
    await a.report({ thingId: keys.id, what: 'left', place: place(11, 1), note: 'private-note' })
    await b.report({ thingId: keys.id, what: 'seen', note: 'offline on B' }).catch(() => undefined)
    expect(b.view().things).toEqual([])

    const file = await a.exportFor(b.myId)
    expect(latin(new Uint8Array(await file.arrayBuffer()))).not.toContain('Keys')
    const got = await b.importFrom(file)
    expect(got.entries).toBe(2)
    expect(got.pictures).toBe(1)
    expect(b.whereIs('keys')).toMatchObject({ state: 'measured', room: { id: 'kitchen' } })
    expect((await b.picture(s1.picture!))?.size).toBe(3000)
    expect(JSON.stringify([...b.allRows()])).not.toContain('private-note')
    expect(await b.importFrom(file)).toEqual({ entries: 0, pictures: 0 })

    await expect(c.importFrom(file)).rejects.toThrow(/another member/)
    const bytes = new Uint8Array(await file.arrayBuffer())
    bytes[bytes.length - 9]! ^= 1
    await expect(b.importFrom(bytes)).rejects.toBeInstanceOf(BadFile)

    // And back: Beto's report travels to Ana by file, without losing anything Ana has.
    tick(MIN, A, B)
    const mine = await b.report({ thingId: keys.id, what: 'took' })
    const n = ids(a).length
    expect(await a.importFrom(await b.exportFor(a.myId))).toMatchObject({ entries: 1 })
    expect(ids(a)).toHaveLength(n + 1)
    expect(a.whereIs('keys')).toMatchObject({ state: 'with-somebody', last: { id: mine.id } })
    await expect(a.exportFor('m-nobody')).rejects.toThrow()
  })

  it('backup under a passphrase, restore on a new device, delete for good', async () => {
    const { net, a, A } = await home2()
    const keys = await a.putThing({ name: 'Keys', picture: random(800) })
    await a.report({ thingId: keys.id, what: 'left', place: place(1, 1), picture: random(900) })
    const file = await A.home.backup(a.id, 'four words and a half', 2000)
    const D = await device('D', net)
    await expect(D.home.restore(file, 'four words and a hat')).rejects.toBeInstanceOf(BadFile)
    const d = await D.home.restore(file, 'four words and a half')
    expect(d.myId).toBe(a.myId)
    expect(d.whereIs('keys')).toMatchObject({ state: 'measured', room: { id: 'kitchen' } })
    expect((await D.home.usage()).pictures).toBe(2)
    expect(ids(d)).toEqual(ids(a))
    // The restored device can go on writing as the same member.
    await d.report({ thingId: keys.id, what: 'took' })
    expect(await d.importFrom(await a.exportFor(a.myId))).toEqual({ entries: 0, pictures: 0 })

    await D.home.deleteHouse(d.id)
    expect(await D.home.houses()).toEqual([])
    expect(await D.home.store.entries(d.id)).toEqual([])
    expect(await D.home.store.blobs(d.id)).toEqual([])
    expect(await D.home.store.get(d.id, 'identity')).toBeUndefined()
    await expect(D.home.open(d.id)).rejects.toThrow(/no keys/)
    // Ana's own copy is untouched.
    expect(a.whereIs('keys')).toMatchObject({ state: 'measured' })
  })
})

describe('a full disk', () => {
  it('entries are kept, a picture is refused, and room is made from pictures nobody needs to find a thing', async () => {
    const net = memoryNet()
    const A = await device('A', net, T0, 1000)
    const a = await A.home.createHouse({ name: 'Home', me: { name: 'Ana', colour: '#000' } })
    const keys = await a.putThing({ name: 'Keys' })
    const first = await a.report({ thingId: keys.id, what: 'left', place: place(1, 1), picture: random(400) })
    const second = await a.report({ thingId: keys.id, what: 'left', place: place(2, 2), picture: random(400) })
    const n = ids(a).length
    await expect(a.report({ thingId: keys.id, what: 'left', place: place(3, 3), picture: random(400) })).rejects.toBeInstanceOf(StoreFull)
    expect(ids(a)).toHaveLength(n)
    // Without the picture the report still fits.
    await a.report({ thingId: keys.id, what: 'left', place: place(3, 3) })
    expect(await a.makeRoom(300)).toBe(400)
    expect(await a.picture(first.picture!)).toBeUndefined()
    expect((await a.picture(second.picture!))?.size).toBe(400)
    // The newest picture of a thing is never dropped, however much is asked for.
    expect(await a.makeRoom(10_000)).toBe(0)
    await a.report({ thingId: keys.id, what: 'left', place: place(4, 4), picture: random(400) })
    expect(ids(a)).toHaveLength(n + 2)
    expect(a.trail(keys.id)).toHaveLength(4)
  })
})

describe('a house with an upper floor', () => {
  it('the storey is not a height: upstairs is upstairs, and a private room below does not hide what lies above it', async () => {
    const { net, a, b, A, B } = await home2()
    // The bedroom is on the first floor, right above Ana's private study.
    const bedroom = { ...square('bedroom', 'Bedroom', 10, 0), level: 1 }
    await a.putRoom(bedroom)
    const book = await a.putThing({ name: 'Book' })
    const lamp = await a.putThing({ name: 'Lamp' })
    await net.quiet()
    const up = floorOf(bedroom)
    expect(up).toBeGreaterThan(2.5)
    // Measured upstairs, no room named: Beto may know. The same spot on the plan, downstairs in the study: he may not.
    await a.report({ thingId: book.id, what: 'left', place: { at: [11, up + 0.8, 1], doubt: 0.2, how: 'label-and-anchor' } })
    await a.report({ thingId: lamp.id, what: 'left', place: { at: [11, 0.8, 1], doubt: 0.2, how: 'label-and-anchor' } })
    await net.quiet()
    expect(b.whereIs('book')).toMatchObject({ state: 'measured', room: { id: 'bedroom' } })
    expect(b.whereIs('lamp')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    expect(a.whereIs('lamp')).toMatchObject({ state: 'measured', room: { id: 'study' } })
    // A report in words upstairs is placed at that floor's height.
    const tools = toolsFor(b)
    const preview = await tools.checkSighting({ thingId: lamp.id, what: 'left', roomId: 'bedroom' })
    expect(preview).toMatchObject({ ok: true, place: { at: [12, up + 0.8, 2], how: 'by-hand', roomId: 'bedroom' } })
    tick(10 * MIN, A, B)
    await tools.reportSighting({ thingId: lamp.id, what: 'left', roomId: 'bedroom' })
    await net.quiet()
    expect(a.whereIs('lamp')).toMatchObject({ state: 'estimated', room: { id: 'bedroom' }, who: { name: 'Beto' } })
  })
})

describe('the house as the agents get it', () => {
  it('answers for its own member only, and a report in words is never a measured place', async () => {
    const { net, a, b } = await home2()
    const keys = await a.putThing({ name: 'Llaves', otherNames: ['keys'] })
    const ring = await a.putThing({ name: 'Ring' })
    await a.putAnchor({ id: 'an1', name: 'Fridge', size: 0.12, pose: { pos: [1, 1, 1], rot: [0, 0, 0, 1] } })
    await a.putAnchor({ id: 'an2', name: 'Desk', size: 0.12, pose: { pos: [11, 1, 1], rot: [0, 0, 0, 1] } })
    await a.report({ thingId: ring.id, what: 'left', place: place(11, 1) })
    await net.quiet()
    const tools: HouseTools = toolsFor(b)
    expect(await tools.myRights()).toMatchObject({ member: { name: 'Beto', rights: 'member' }, house: { name: 'Casa Azul', demo: false }, someRoomsHidden: false, mayReportSightings: true, mayRegisterThings: true, picturesToModel: false })
    expect((await tools.myRights()).rooms.map((r) => r.id)).toEqual(['kitchen'])
    expect((await tools.listLandmarks()).map((l) => l.name)).toEqual(['Fridge'])
    expect((await tools.listThings()).map((t) => [t.thing.name, t.state]).sort()).toEqual([['Llaves', 'unknown'], ['Ring', 'unknown']])
    expect(await tools.whereAmI()).toEqual({ state: 'unknown', reason: 'not-started' })

    expect(await tools.checkSighting({ thingId: keys.id, what: 'left' })).toMatchObject({ ok: false })
    expect(await tools.checkSighting({ thingId: keys.id, what: 'left', roomId: 'study' })).toEqual({ ok: false, reason: 'No such room.' })
    expect(await tools.checkSighting({ thingId: 'nope', what: 'seen', roomId: 'kitchen' })).toMatchObject({ ok: false })
    const n = ids(b).length
    const preview = await tools.checkSighting({ thingId: keys.id, what: 'left', roomId: 'kitchen', note: 'on the table' })
    expect(preview).toMatchObject({ ok: true, byName: 'Beto', room: { id: 'kitchen' }, place: { how: 'by-hand' } })
    expect(ids(b)).toHaveLength(n)
    expect(await tools.reportSighting({ thingId: keys.id, what: 'left', roomId: 'kitchen', note: 'on the table' })).toMatchObject({ ok: true })
    await net.quiet()
    expect(a.whereIs('keys')).toMatchObject({ state: 'estimated', notes: ['by-hand'], room: { id: 'kitchen' }, who: { name: 'Beto' } })
    expect(await tools.whereIs('llaves')).toMatchObject({ state: 'estimated' })
    expect((await tools.listThings({ text: 'lllaves' })).map((t) => t.thing.name)).toEqual(['Llaves'])
    const record = await tools.whoHadIt('keys')
    expect(record).toMatchObject({ state: 'ok', withheld: false })
    expect(record.state === 'ok' && record.entries.map((e) => e.byName)).toEqual(['Beto'])
    expect(await tools.whoHadIt('ring')).toEqual({ state: 'unknown', reason: 'never-seen' })
    expect(await tools.whoHadIt('unicorn')).toEqual({ state: 'unknown', reason: 'no-such-thing' })
  })
})
