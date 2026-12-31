// The house as the agents get it: one object for one member. Nothing in here takes "who is asking".
// The screen parts (guide, map, where the phone is) belong to the app and are passed through.

import type { GuideStatus, HouseTools, Landmark, NewSighting, Refusal, RightsReport, SightingPreview, ThingRow, Trail, Whereabouts } from '../agent/house-tools'
import type { Place, Room } from '../model'
import { trail, whereIs, whereIsThing } from './answer'
import type { House } from './house'
import { candidates, pick } from './names'
import { floorOf } from '../see/place'
import { inside } from './state'

export interface ScreenTools {
  whereAmI(): Promise<Whereabouts>
  startGuide(thingId: string): Promise<GuideStatus | Refusal>
  stopGuide(): Promise<{ ok: true }>
  showOnMap(target: { thingId: string } | { roomId: string }): Promise<{ ok: true; shown: 'thing' | 'room'; room?: Room } | Refusal>
}

const noScreen: ScreenTools = {
  whereAmI: async () => ({ state: 'unknown', reason: 'not-started' }),
  startGuide: async () => ({ ok: false, reason: 'This page has no guide.' }),
  stopGuide: async () => ({ ok: true }),
  showOnMap: async () => ({ ok: false, reason: 'This page has no map.' }),
}

/** A place said in words is the middle of the room, with a doubt as wide as the room. Never called measured. */
function roomPlace(room: Room): Place {
  const xs = room.floor.map((p) => p[0]), zs = room.floor.map((p) => p[1])
  let cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2
  // The middle of an L-shaped room can lie outside it. The point has to be inside: a guest's report counts only there.
  if (!inside(room.floor, cx, cz)) {
    const n = room.floor.length
    search: for (const t of [0.5, 0.25, 0.75, 0.1, 0.9]) for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      const [ax, az] = room.floor[i]!, [bx, bz] = room.floor[j]!
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t
      if (inside(room.floor, x, z)) { cx = x; cz = z; break search }
    }
  }
  const doubt = Math.max(0.5, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2)
  // `level` is the storey, not metres: the floor's height comes from floorOf.
  return { at: [cx, floorOf(room) + 0.8, cz], doubt, how: 'by-hand', roomId: room.id }
}

/** `house` answers as its own device's member. `opts.picturesToModel`: what the person chose in the settings. */
export function toolsFor(house: House, screen: ScreenTools = noScreen, opts: { picturesToModel?: () => boolean } = {}): HouseTools {
  const check = async (r: NewSighting): Promise<SightingPreview | Refusal> => {
    const view = house.view()
    if (!view.me) return { ok: false, reason: 'Your access to this house has ended.' }
    const thing = view.things.find((t) => t.id === r.thingId && !t.retired)
    if (!thing) return { ok: false, reason: 'No such thing is registered in this house.' }
    if (r.what !== 'seen' && r.what !== 'took' && r.what !== 'left') return { ok: false, reason: 'A report says seen, took or left.' }
    const room = r.roomId ? view.house.rooms.find((x) => x.id === r.roomId) : undefined
    if (r.roomId && !room) return { ok: false, reason: 'No such room.' }
    if (r.what !== 'took' && !room) return { ok: false, reason: 'Say in which room, or use the camera to measure the place.' }
    const note = r.note?.slice(0, 500)
    return { ok: true, thing, what: r.what, byName: view.me.name, ...(room && r.what !== 'took' ? { room, place: roomPlace(room) } : {}), ...(note ? { note } : {}) }
  }
  return {
    ...screen,
    async myRights(): Promise<RightsReport> {
      const view = house.view()
      const me = view.me ?? { id: house.myId, name: '', rights: 'guest' as const }
      return {
        member: { id: me.id, name: me.name, rights: me.rights }, ...(view.me?.until !== undefined ? { until: view.me.until } : {}),
        house: { id: house.id, name: view.house.name, demo: !!view.house.demo }, rooms: view.house.rooms, someRoomsHidden: view.someRoomsClosed,
        mayReportSightings: !!view.me, mayRegisterThings: !!view.me && view.me.rights !== 'guest', picturesToModel: !!opts.picturesToModel?.(),
      }
    },
    async listThings(filter): Promise<ThingRow[]> {
      const view = house.view()
      let things = view.things.filter((t) => !t.retired)
      if (filter?.text?.trim()) things = candidates(filter.text, things, view.members, view.me?.id).map((c) => c.thing)
      return things.map((thing) => {
        const a = whereIsThing(view, thing)
        const last = 'last' in a ? a.last : undefined
        return { thing, state: a.state, ...('room' in a && a.room ? { roomId: a.room.id } : {}), ...(last ? { lastAt: last.at } : {}) }
      })
    },
    async whereIs(thing) { return whereIs(house.view(), thing) },
    async whoHadIt(thing, limit = 5): Promise<Trail> {
      const view = house.view()
      if (!view.me) return { state: 'unknown', reason: 'not-allowed' }
      const { one, several } = pick(candidates(thing, view.things, view.members, view.me.id))
      if (several) return { state: 'ask-which', candidates: several }
      if (!one) return { state: 'unknown', reason: 'no-such-thing' }
      const steps = trail(view, one.id)
      if (steps.length === 0) return { state: 'unknown', reason: 'never-seen' }
      const entries = steps.flatMap((s) => (s.kind === 'sighting' && !s.seen.retracted
        ? [{ sighting: s.seen.sighting, byName: s.seen.camera?.name ?? s.seen.by?.name ?? '', ...(s.seen.room ? { room: s.seen.room } : {}) }] : []))
      // True only for the owner of the thing, who is told that a report exists where they may not look. Nobody else can tell.
      return { state: 'ok', thing: one, entries: entries.slice(0, Math.min(20, Math.max(1, limit))), withheld: steps.some((s) => s.kind === 'withheld') }
    },
    async listLandmarks(): Promise<Landmark[]> {
      const view = house.view()
      const out: Landmark[] = []
      for (const a of view.house.anchors) {
        if (!a.pose) continue
        const at = a.pose.pos
        const room = view.house.rooms.find((r) => inside(r.floor, at[0], at[2]))
        out.push({ id: a.id, name: a.name, at: a.pose.pos, ...(room ? { room } : {}) })
      }
      return out
    },
    checkSighting: check,
    async reportSighting(r) {
      const p = await check(r)
      if (!p.ok) return p
      try {
        return { ok: true, sighting: await house.report({ thingId: r.thingId, what: r.what, ...(p.place ? { place: p.place } : {}), ...(p.note ? { note: p.note } : {}) }) }
      } catch (e) { return { ok: false, reason: e instanceof Error ? e.message : 'It could not be written.' } }
    },
  }
}
