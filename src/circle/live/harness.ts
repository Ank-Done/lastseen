// The page that run-live.mjs drives in real browsers. It exposes the circle's calls as `window.ls`, with plain
// JSON in and out, so the script can play two people on two phones. Invented demo data only.
import { joinRoom } from 'trystero'
import type { Room } from '../../model'
import { broadcastTransport, openHome, trysteroTransport } from '../index'
import type { Home, House, JoinAsk, Session, Transport, TrysteroJoin } from '../index'
import { bestAlg } from '../keys'
import type { Alg } from '../keys'

let home: Home
let house: House | undefined
const sessions = new Map<string, Session>()
let ask: { ask: JoinAsk; answer: (yes: boolean) => void } | undefined
const join: { code?: string; done?: boolean; error?: string } = {}
const events: string[] = []

const square = (id: string, name: string, x: number, z: number, onlyFor?: string[]): Room =>
  ({ id, name, floor: [[x, z], [x + 4, z], [x + 4, z + 4], [x, z + 4]], level: 0, height: 2.5, ...(onlyFor ? { onlyFor } : {}) })
const transport = (kind: string): Transport => (kind === 'tabs' ? broadcastTransport() : trysteroTransport(joinRoom satisfies TrysteroJoin, { onTrouble: (t) => events.push('trouble:' + t.code) }))
const watch = (h: House): void => { for (const ev of ['peers', 'revoked', 'full'] as const) h.on(ev, () => events.push(ev)) }
const need = (): House => { if (!house) throw new Error('no house open in this page'); return house }

const ls = {
  async start(alg?: Alg) { home = await openHome(alg ? { alg } : {}); return { best: await bestAlg(), houses: (await home.houses()).map((h) => ({ id: h.id, name: h.name, me: h.me?.name })) } },
  async create(name: string, me: string) {
    house = await home.createHouse({ name, me: { name: me, colour: '#c2410c' } })
    watch(house)
    await house.putRoom(square('kitchen', 'Kitchen', 0, 0))
    await house.putRoom(square('study', 'Study', 10, 0, [house.myId]))
    return { id: house.id, alg: house.identity.sign.alg }
  },
  async open(id: string) { house = await home.open(id); watch(house); return { name: house.name, me: house.member?.name, alg: house.identity.sign.alg } },
  connect(kind: string) {
    sessions.get(kind)?.stop()
    sessions.set(kind, need().connect(transport(kind), { confirmJoin: (a) => new Promise<boolean>((answer) => { ask = { ask: a, answer } }) }))
    return true
  },
  disconnect() { for (const s of sessions.values()) s.stop(); sessions.clear(); return true },
  async invite(rights: 'member' | 'guest') { return (await need().invite({ rights }, 'https://example.invalid/')).link },
  asked() { return ask?.ask ?? null },
  answer(yes: boolean) { ask?.answer(yes); ask = undefined; return true },
  join(link: string, me: string, kind: string, waitMs: number) {
    join.code = undefined; join.done = false; join.error = undefined
    home.join(link, { name: me, colour: '#2563eb' }, transport(kind), { waitMs, onCode: (c) => { join.code = c } })
      .then((h) => { house = h; watch(h); join.done = true }, (e: unknown) => { join.error = String(e) })
    return true
  },
  joining() { return { ...join, alg: house?.identity.sign.alg } },
  async putThing(name: string, ownerName?: string) {
    const owner = ownerName ? need().members().find((m) => m.name === ownerName)?.id : undefined
    return (await need().putThing({ name, ...(owner ? { ownerId: owner } : {}) })).id
  },
  async report(thingId: string, what: 'seen' | 'took' | 'left', x?: number, z?: number, pictureBytes = 0, note?: string) {
    let picture: Uint8Array<ArrayBuffer> | undefined
    if (pictureBytes) { picture = new Uint8Array(pictureBytes); for (let i = 0; i < pictureBytes; i += 65536) crypto.getRandomValues(picture.subarray(i, Math.min(pictureBytes, i + 65536))) }
    const s = await need().report({ thingId, what, ...(x !== undefined && z !== undefined ? { place: { at: [x, 0.8, z], doubt: 0.2, how: 'label-and-anchor' as const } } : {}), ...(picture ? { picture } : {}), ...(note ? { note } : {}) })
    return { id: s.id, picture: s.picture ?? null }
  },
  whereIs(text: string) { const t = need().whereIs(text); return { state: t.state, reason: 'reason' in t ? t.reason : undefined, room: 'room' in t ? t.room?.id : undefined, who: t.who?.name, notes: t.notes } },
  async pictureSize(id: string) { return (await need().picture(id))?.size ?? null },
  holds(text: string) { return JSON.stringify([...need().allRows()]).includes(text) },
  count() { return [...need().allRows()].length },
  rooms() { return need().view().house.rooms.map((r) => r.id) },
  me() { return need().member ?? null },
  members() { return need().members().map((m) => m.name).sort() },
  peers() { return [...new Set([...sessions.values()].flatMap((s) => s.peers().map((m) => m.name)))].sort() },
  events() { return events.splice(0) },
  async revoke(name: string) { const m = need().members().find((x) => x.name === name); if (!m) throw new Error('no such member'); await need().revoke(m.id); return true },
  async fileFor(name: string) { const m = need().members().find((x) => x.name === name); if (!m) throw new Error('no such member'); return Array.from(new Uint8Array(await (await need().exportFor(m.id)).arrayBuffer())) },
  async takeFile(bytes: number[]) { return need().importFrom(new Uint8Array(bytes)) },
  async usage() { return home.usage() },
}
;(globalThis as unknown as { ls: typeof ls }).ls = ls
