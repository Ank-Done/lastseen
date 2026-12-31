import { describe, expect, it } from 'vitest'
import { THING_CODE } from '../model'
import { DISCLAIMER, trail, whereIs, whoHadItLast } from './answer'
import { candidates, fold, parseAsk, pick, slips, stem } from './names'
import { DAY, HOUR, MIN, ana, beto, caro, place, seen, square, thing, view } from './testkit'

const keys = thing('t-keys', 'Llaves de casa', { otherNames: ['house keys'], ownerId: ana.id })
const carKeys = thing('t-car', 'Car keys', { otherNames: ['llaves del coche'], ownerId: beto.id })
const wallet = thing('t-wallet', 'Cartera', { otherNames: ['billetera café'], ownerId: ana.id })
const phone = thing('t-phone', 'Teléfono de Caro', { ownerId: caro.id })
const p14 = thing('t-p14', 'Pallet 14')
const p15 = thing('t-p15', 'Pallet 15')
const old = thing('t-old', 'Paraguas', { retired: true })
const all = [keys, carKeys, wallet, phone, p14, p15, old]
const kitchen = square('kitchen', 'Kitchen', 0, 0)
const one = (text: string, things = all, asker = ana.id) => pick(candidates(text, things, [ana, beto, caro], asker))

describe('names: what did the person mean?', () => {
  it('folds accents, case and punctuation', () => {
    expect(fold('¿Dónde ESTÁN mis llaves?')).toBe('donde estan mis llaves')
    expect(stem('llaves')).toBe(stem('llave'))
    expect(stem('keys')).toBe(stem('key'))
    expect(stem('14')).toBe('14')
  })
  it('counts slips, with swapped letters as one', () => {
    expect(slips('wallet', 'walet', 2)).toBe(1)
    expect(slips('llaves', 'llvaes', 2)).toBe(1)
    expect(slips('keys', 'phone', 1)).toBe(2)
  })
  it('takes a question apart', () => {
    expect(parseAsk('¿Dónde están mis llaves?', [ana, beto])).toEqual({ words: [stem('llaves')], mine: true })
    expect(parseAsk("where are Beto's keys", [ana, beto])).toEqual({ words: ['key'], mine: false, ownerId: beto.id })
    expect(parseAsk('las llaves de Ana', [ana, beto]).ownerId).toBe(ana.id)
    expect(parseAsk('llaves de casa', [ana, beto]).ownerId).toBeUndefined()
  })
  it.each([
    ['¿Dónde está mi cartera?', wallet.id], ['where is my wallet', wallet.id], ['walet', wallet.id], ['billetera', wallet.id], ['WALLETS', wallet.id],
    ['el telefono', phone.id], ['have you seen the phone?', phone.id], ['celular de caro', phone.id], ['telefno', phone.id],
    ['pallet 14', p14.id], ['tarima 15', p15.id], ['llaves del coche', carKeys.id], ['car keys', carKeys.id], ['house keys', keys.id], ['llaves de casa', keys.id],
    [keys.id, keys.id], [THING_CODE + p14.id, p14.id],
  ])('%s', (text, id) => { expect(one(text).one?.id).toBe(id) })

  it('asks which when several fit, and uses "my" and a name to decide', () => {
    expect(one('keys', all, caro.id).several?.map((t) => t.id).sort()).toEqual([carKeys.id, keys.id].sort())
    expect(one('las llaves', all, caro.id).several).toHaveLength(2)
    expect(one('my keys', all, ana.id).one?.id).toBe(keys.id)
    expect(one('mis llaves', all, beto.id).one?.id).toBe(carKeys.id)
    expect(one("Beto's keys", all, ana.id).one?.id).toBe(carKeys.id)
    expect(one('las llaves de Ana', all, beto.id).one?.id).toBe(keys.id)
    expect(one('pallet', all).several?.map((t) => t.id).sort()).toEqual([p14.id, p15.id])
  })
  it('never guesses: no fit, an empty question, a retired thing, a number that is not the same', () => {
    expect(one('unicornio')).toEqual({})
    expect(one('where is it?')).toEqual({})
    expect(one('paraguas')).toEqual({})
    expect(one('pallet 16').one).toBeUndefined()
  })
})

describe('whereIs', () => {
  it('says so when the thing does not exist, was never seen, or the asker is not in the circle', () => {
    expect(whereIs(view(all, []), 'unicorn')).toMatchObject({ state: 'unknown', reason: 'no-such-thing' })
    expect(whereIs(view(all, []), 'wallet')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
    expect(whereIs(view(all, [seen(wallet.id, MIN, { place: place(1, 1) })], { me: undefined }), 'wallet')).toMatchObject({ state: 'unknown', reason: 'not-allowed' })
    expect(whereIs(view(all, []), 'keys', undefined)).toMatchObject({ state: 'ask-which' })
  })
  it('measured: a recent sighting by label and anchor within the doubt that may be called measured', () => {
    const a = whereIs(view(all, [seen(wallet.id, 10 * MIN, { place: place(1, 1, 0.2), room: kitchen, by: beto })]), 'mi cartera')
    expect(a).toMatchObject({ state: 'measured', thing: { id: wallet.id }, room: { id: 'kitchen' }, ageMs: 10 * MIN, who: { id: beto.id }, notes: [] })
  })
  it('estimated: too much doubt, typed by hand, or old', () => {
    expect(whereIs(view(all, [seen(wallet.id, MIN, { place: place(1, 1, 0.5) })]), 'wallet')).toMatchObject({ state: 'estimated', notes: [] })
    expect(whereIs(view(all, [seen(wallet.id, MIN, { place: place(1, 1, 0.1, 'by-hand') })]), 'wallet')).toMatchObject({ state: 'estimated', notes: ['by-hand'] })
    const a = whereIs(view(all, [seen(wallet.id, 4 * DAY, { place: place(1, 1, 0.1) })]), 'wallet')
    expect(a).toMatchObject({ state: 'estimated', notes: ['old'], ageMs: 4 * DAY })
    expect(whereIs(view(all, [seen(wallet.id, 4 * DAY, { place: place(1, 1, 0.1) })]), 'wallet', { conflictWindowMs: 0, oldAfterMs: 7 * DAY })).toMatchObject({ state: 'measured' })
  })
  it('the newest report wins when time separates them', () => {
    const a = whereIs(view(all, [seen(wallet.id, HOUR, { place: place(1, 1) }), seen(wallet.id, 10 * MIN, { place: place(9, 9), by: beto })]), 'wallet')
    expect(a).toMatchObject({ state: 'measured', last: { place: { at: [9, 0.8, 9] } }, notes: [] })
    expect('rivals' in a).toBe(false)
  })
  it('took: the thing is with a person, not at a place; left puts it at a place again', () => {
    const took = [seen(wallet.id, HOUR, { place: place(1, 1) }), seen(wallet.id, 20 * MIN, { what: 'took', by: beto })]
    const a = whereIs(view(all, took), 'wallet')
    expect(a).toMatchObject({ state: 'with-somebody', who: { id: beto.id }, ageMs: 20 * MIN })
    expect('room' in a).toBe(false)
    const back = whereIs(view(all, [...took, seen(wallet.id, 5 * MIN, { what: 'left', by: beto, place: place(5, 5), room: kitchen })]), 'wallet')
    expect(back).toMatchObject({ state: 'measured', room: { id: 'kitchen' }, who: { id: beto.id } })
    expect(whereIs(view(all, [seen(wallet.id, 5 * DAY, { what: 'took', by: beto })]), 'wallet')).toMatchObject({ state: 'with-somebody', notes: ['old'] })
  })
  it('a later report without a place does not erase the place, and is mentioned', () => {
    const a = whereIs(view(all, [seen(wallet.id, HOUR, { place: place(1, 1) }), seen(wallet.id, 5 * MIN, { by: beto })]), 'wallet')
    expect(a).toMatchObject({ state: 'measured', ageMs: HOUR, notes: ['seen-since-without-place'] })
  })
  it('reports from the same moment that disagree: the better measurement, called estimated, with the other shown', () => {
    const typed = seen(wallet.id, 5 * MIN, { place: place(8, 8, 1, 'by-hand'), by: beto })
    const measured = seen(wallet.id, 5 * MIN + 40_000, { place: place(1, 1, 0.15), by: caro })
    const a = whereIs(view(all, [measured, typed]), 'wallet')
    expect(a).toMatchObject({ state: 'estimated', last: { id: measured.sighting.id }, who: { id: caro.id }, notes: ['conflict'] })
    expect(a.rivals?.map((r) => r.sighting.id)).toEqual([typed.sighting.id])
    // Close enough to be the same spot: no conflict.
    const near = whereIs(view(all, [seen(wallet.id, 5 * MIN + 40_000, { place: place(1, 1, 0.2) }), seen(wallet.id, 5 * MIN, { place: place(1.2, 1.1, 0.2), by: beto })]), 'wallet')
    expect(near).toMatchObject({ state: 'measured', notes: [] })
    // The later reporter had seen the earlier report and names another place: the thing moved, nobody disagrees.
    const moved = seen(wallet.id, 5 * MIN, { place: place(8, 8, 0.2), by: beto, knew: Number.MAX_SAFE_INTEGER })
    expect(whereIs(view(all, [seen(wallet.id, 5 * MIN + 40_000, { place: place(1, 1, 0.15), by: caro }), moved]), 'wallet')).toMatchObject({ state: 'measured', last: { id: moved.sighting.id }, notes: [] })
  })
  it('a withdrawn report does not count', () => {
    const a = whereIs(view(all, [seen(wallet.id, HOUR, { place: place(1, 1) }), seen(wallet.id, 5 * MIN, { place: place(9, 9), retracted: true })]), 'wallet')
    expect(a).toMatchObject({ state: 'measured', last: { place: { at: [1, 0.8, 1] } } })
    expect(whereIs(view(all, [seen(wallet.id, 5 * MIN, { place: place(9, 9), retracted: true })]), 'wallet')).toMatchObject({ state: 'unknown', reason: 'never-seen' })
  })
  it('a clock in doubt is never called measured', () => {
    expect(whereIs(view(all, [seen(wallet.id, MIN, { place: place(1, 1, 0.1), clockDoubt: true })]), 'wallet')).toMatchObject({ state: 'estimated', notes: ['clock-doubt'] })
  })
  it('marks a demo house', () => {
    const v = view(all, [seen(wallet.id, MIN, { place: place(1, 1) })])
    v.house.demo = true
    expect(whereIs(v, 'wallet').notes).toEqual(['demo'])
  })
  it('the owner of a thing is told who reported it where they may not look, and no place', () => {
    const v = view(all, [seen(wallet.id, HOUR, { place: place(1, 1) })], { withheld: [{ thingId: wallet.id, what: 'left', when: view([], []).now - MIN, order: view([], []).now - MIN, by: beto }] })
    const a = whereIs(v, 'wallet')
    expect(a).toMatchObject({ state: 'unknown', reason: 'not-allowed', who: { id: beto.id }, notes: ['place-withheld'] })
    expect(JSON.stringify(a)).not.toContain('"at":[')
  })
})

describe('trail and whoHadItLast', () => {
  const cam = { id: 'cam1', name: 'Hall camera', hostId: ana.id }
  it('trail is newest first and keeps withdrawn reports, marked', () => {
    const s = [seen(keys.id, HOUR, { place: place(1, 1) }), seen(keys.id, 30 * MIN, { what: 'took', by: beto }), seen(keys.id, 10 * MIN, { place: place(2, 2), retracted: true }), seen(wallet.id, MIN)]
    const t = trail(view(all, s), keys.id)
    expect(t.map((x) => (x.kind === 'sighting' ? x.seen.sighting.what : 'w'))).toEqual(['seen', 'took', 'seen'])
    expect(t.map((x) => x.ageMs)).toEqual([10 * MIN, 30 * MIN, HOUR])
    expect(t[0]).toMatchObject({ kind: 'sighting', seen: { retracted: { by: ana.id } } })
  })
  it('known: the last person who said they took it, with later sightings by others listed', () => {
    const s = [seen(keys.id, 2 * HOUR, { place: place(1, 1) }), seen(keys.id, HOUR, { what: 'took', by: beto }), seen(keys.id, 5 * MIN, { by: caro, place: place(3, 3) })]
    const r = whoHadItLast(view(all, s), keys.id)
    expect(r).toMatchObject({ state: 'known', holder: { id: beto.id }, basis: 'took', ageMs: HOUR, disclaimer: DISCLAIMER })
    expect(r.state === 'known' && r.since).toHaveLength(1)
  })
  it('known by "left": whoever put it there had it', () => {
    expect(whoHadItLast(view(all, [seen(keys.id, HOUR, { what: 'left', by: caro, place: place(1, 1) })]), keys.id)).toMatchObject({ state: 'known', holder: { id: caro.id }, basis: 'left' })
  })
  it('only reported: seeing a thing is not having it, and a camera is not a person', () => {
    const r = whoHadItLast(view(all, [seen(keys.id, HOUR, { by: beto, place: place(1, 1) })]), keys.id)
    expect(r).toMatchObject({ state: 'only-reported', reporter: { id: beto.id }, disclaimer: DISCLAIMER })
    const c = whoHadItLast(view(all, [seen(keys.id, HOUR, { camera: cam, place: place(1, 1, 0.3, 'camera') })]), keys.id)
    expect(c).toMatchObject({ state: 'only-reported', camera: { id: 'cam1' } })
    expect(c.state === 'only-reported' && c.reporter).toBeUndefined()
  })
  it('a withdrawn "took" accuses nobody', () => {
    const r = whoHadItLast(view(all, [seen(keys.id, 2 * HOUR, { by: caro, place: place(1, 1) }), seen(keys.id, HOUR, { what: 'took', by: beto, retracted: true })]), keys.id)
    expect(r).toMatchObject({ state: 'only-reported', reporter: { id: caro.id } })
  })
  it('unknown: never seen, no such thing, not in the circle', () => {
    expect(whoHadItLast(view(all, []), keys.id)).toEqual({ state: 'unknown', reason: 'never-seen' })
    expect(whoHadItLast(view(all, []), 'nope')).toEqual({ state: 'unknown', reason: 'no-such-thing' })
    expect(whoHadItLast(view(all, [], { me: undefined }), keys.id)).toEqual({ state: 'unknown', reason: 'not-allowed' })
    expect(trail(view(all, [seen(keys.id, MIN)], { me: undefined }), keys.id)).toEqual([])
  })
})
