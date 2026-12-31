// Helpers for the tests of this folder: simulated devices with their own disk and clock, and views made by hand.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import type { Member, Place, Room, Sighting, Thing } from '../model'
import { openStore } from '../store'
import type { Seen, View } from './gate'
import type { Home } from './home'
import { openHome } from './home'
import type { House } from './house'
import type { MemoryNet, Transport } from './transport'

export const T0 = Date.UTC(2026, 11, 30, 12, 0, 0)
export const MIN = 60_000, HOUR = 3600_000, DAY = 24 * HOUR

export interface Device { name: string; home: Home; clock: { t: number }; transport: Transport }
export async function device(name: string, net: MemoryNet, t = T0, maxBlobBytes?: number): Promise<Device> {
  const clock = { t }
  const store = await openStore({ name: 'ls-' + name + Math.random(), indexedDB: new IDBFactory(), ...(maxBlobBytes !== undefined ? { maxBlobBytes } : {}) })
  return { name, clock, transport: net.device(name), home: await openHome({ store, now: () => clock.t }) }
}

/** `owner` invites, `joiner` joins over the simulated network, both stay connected. */
export async function bring(net: MemoryNet, owner: House, ownerDev: Device, joiner: Device, who: { name: string; colour?: string }, invite: Parameters<House['invite']>[0] = { rights: 'member' }): Promise<House> {
  const inv = await owner.invite(invite, 'https://example.invalid/app/')
  await net.quiet()
  const house = await joiner.home.join(inv.link, { name: who.name, colour: who.colour ?? '#2563eb' }, joiner.transport, { waitMs: 5000 })
  house.connect(joiner.transport)
  await net.quiet()
  void ownerDev
  return house
}

export const square = (id: string, name: string, x: number, z: number, size = 4, onlyFor?: string[]): Room =>
  ({ id, name, floor: [[x, z], [x + size, z], [x + size, z + size], [x, z + size]], level: 0, height: 2.5, ...(onlyFor ? { onlyFor } : {}) })
export const place = (x: number, z: number, doubt = 0.2, how: Place['how'] = 'label-and-anchor', roomId?: string): Place =>
  ({ at: [x, 0.8, z], doubt, how, ...(roomId ? { roomId } : {}) })

// ---- views by hand, for the pure functions

export const ana: Member = { id: 'm-ana', name: 'Ana', colour: '#c2410c', rights: 'owner' }
export const beto: Member = { id: 'm-beto', name: 'Beto', colour: '#2563eb', rights: 'member' }
export const caro: Member = { id: 'm-caro', name: 'Caro López', colour: '#15803d', rights: 'guest' }
export const thing = (id: string, name: string, more: Partial<Thing> = {}): Thing => ({ id, name, otherNames: [], ...more })

let n = 0
/** A sighting as the gate hands it on. `agoMs` before `T0`; later calls get a later place in the order unless `order` says otherwise. */
export function seen(thingId: string, agoMs: number, more: { what?: Sighting['what']; by?: Member; place?: Place; room?: Room; retracted?: boolean; clockDoubt?: boolean; order?: number; knew?: number; camera?: { id: string; name: string; hostId: string }; note?: string } = {}): Seen {
  const by = more.by ?? ana
  const when = T0 - agoMs
  n++
  return {
    sighting: { id: 's' + n, thingId, at: when, by: more.camera ? { kind: 'camera', id: more.camera.id } : { kind: 'member', id: by.id }, what: more.what ?? 'seen', ...(more.place ? { place: more.place } : {}), ...(more.note ? { note: more.note } : {}) },
    entryId: 'e' + n, order: more.order ?? when, logged: more.order ?? when, knew: more.knew ?? 0, when, by, clockDoubt: !!more.clockDoubt,
    ...(more.camera ? { camera: more.camera } : {}), ...(more.room ? { room: more.room } : {}), ...(more.retracted ? { retracted: { by: by.id } } : {}),
  }
}
export function view(things: Thing[], sightings: Seen[], more: Partial<View> = {}): View {
  return {
    now: T0, me: ana, house: { id: 'h', name: 'Home', rooms: [], anchors: [], scan: { keyframes: [] } }, things,
    sightings: [...sightings].sort((a, b) => b.order - a.order), withheld: [], members: [ana, beto, caro], cameras: [], someRoomsClosed: false, ...more,
  }
}
