// A small house that lives in memory: for tests, for the walk without a key when the app has no house open,
// and for what a stranger's agent site may ask about (the demo house, never a home).
// Every person, thing and time in it is invented (see demo-house.json).
import type { Answer, Member, Place, Room, Sighting, Thing, Vec3 } from '../model'
import { MEASURED_WITHIN } from '../model'
import type {
  GuideStatus, HouseTools, Landmark, NewSighting, Refusal, RightsReport, SightingPreview, ThingRow, Trail, TrailEntry, Whereabouts,
} from './house-tools'
import demo from './demo-house.json'

interface RawSighting {
  id: string; thingId: string; minutesAgo: number; by: { kind: string; id: string }; what: string
  roomId?: string; at?: number[]; doubt?: number; how?: string; note?: string
}

export interface FakeOptions {
  /** Member id the tools answer for. Default: the owner. */
  as?: string
  now?: number
  /** Where the phone is, if the test wants one. */
  you?: Whereabouts
  /** Called for every screen action, so a test can see it. */
  onScreen?: (what: 'guide' | 'stop' | 'map', detail: unknown) => void
}

/** Lower case, no accents, single spaces. */
export const plainWords = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function fakeHouse(options: FakeOptions = {}): HouseTools & { sightings(): Sighting[] } {
  const now = options.now ?? Date.now()
  const members = demo.members as Member[]
  const me = members.find((m) => m.id === (options.as ?? 'm-ana'))
  if (!me) throw new Error(`No such member in the demo house: ${options.as}`)
  const rooms = demo.rooms as unknown as Room[]
  const things = demo.things as Thing[]
  const sightings: Sighting[] = (demo.sightings as RawSighting[]).map((s) => ({
    id: s.id, thingId: s.thingId, at: now - s.minutesAgo * 60_000,
    by: s.by as Sighting['by'], what: s.what as Sighting['what'],
    ...(s.at ? { place: { at: s.at as unknown as Vec3, doubt: s.doubt ?? 1, how: (s.how ?? 'by-hand') as Place['how'], roomId: s.roomId } } : {}),
    ...(s.note ? { note: s.note } : {}),
  }))

  const maySee = (room: Room): boolean =>
    me.rights === 'owner' || (room.onlyFor ? room.onlyFor.includes(me.id) : me.rights !== 'guest')
  const roomOf = (id?: string): Room | undefined => rooms.find((r) => r.id === id)
  const hidden = (s: Sighting): boolean => {
    const room = roomOf(s.place?.roomId)
    return !!room && !maySee(room)
  }
  const nameOf = (by: Sighting['by']): string =>
    by.kind === 'camera'
      ? demo.cameras.find((c) => c.id === by.id)?.name ?? 'A camera'
      : members.find((m) => m.id === by.id)?.name ?? 'Somebody'
  const trailOf = (thingId: string): Sighting[] =>
    sightings.filter((s) => s.thingId === thingId).sort((a, b) => b.at - a.at)

  const find = (text: string): Thing[] => {
    const wanted = plainWords(text)
    if (!wanted) return []
    const byId = things.filter((t) => t.id === text.trim())
    if (byId.length) return byId
    const exact = things.filter((t) => plainWords(t.name) === wanted)
    if (exact.length) return exact
    return things.filter((t) => [t.name, ...t.otherNames].some((n) => {
      const name = plainWords(n)
      return name === wanted || name.includes(wanted) || wanted.includes(name)
    }))
  }

  const answerFor = (thing: Thing): Answer => {
    const last = trailOf(thing.id)[0]
    if (!last) return { state: 'unknown', reason: 'never-seen' }
    if (hidden(last)) return { state: 'unknown', reason: 'not-allowed' }
    const ageMs = now - last.at
    if (last.what === 'took' || !last.place) return { state: 'with-somebody', thing, last, ageMs }
    const measured = last.place.doubt <= MEASURED_WITHIN && last.place.how.startsWith('label')
    const room = roomOf(last.place.roomId)
    return { state: measured ? 'measured' : 'estimated', thing, last: { ...last, place: last.place }, ...(room ? { room } : {}), ageMs }
  }

  const whereIs = async (text: string): Promise<Answer> => {
    const found = find(text)
    if (found.length === 0) return { state: 'unknown', reason: 'no-such-thing' }
    if (found.length > 1) return { state: 'ask-which', candidates: found }
    return answerFor(found[0]!)
  }

  const check = async (report: NewSighting): Promise<SightingPreview | Refusal> => {
    if (me.rights === 'guest') return { ok: false, reason: 'A guest may look, not report.' }
    const thing = things.find((t) => t.id === report.thingId)
    if (!thing) return { ok: false, reason: 'No thing with that id. Use an id from list_things.' }
    const room = roomOf(report.roomId)
    if (report.roomId && (!room || !maySee(room))) return { ok: false, reason: 'No room with that id. Use an id from my_rights.' }
    if (report.what !== 'took' && !room) return { ok: false, reason: 'Say which room it is in.' }
    const place: Place | undefined = room && report.what !== 'took'
      ? { at: centre(room), doubt: Math.max(1, radius(room)), how: 'by-hand', roomId: room.id }
      : undefined
    return {
      ok: true, thing, what: report.what, byName: me.name,
      ...(room ? { room } : {}), ...(place ? { place } : {}), ...(report.note ? { note: report.note } : {}),
    }
  }

  return {
    sightings: () => sightings,

    async myRights(): Promise<RightsReport> {
      const seen = rooms.filter(maySee)
      return {
        member: { id: me.id, name: me.name, rights: me.rights },
        house: { id: demo.house.id, name: demo.house.name, demo: true },
        rooms: seen, someRoomsHidden: seen.length < rooms.length,
        mayReportSightings: me.rights !== 'guest', mayRegisterThings: me.rights === 'owner', picturesToModel: false,
      }
    },

    async listThings(filter): Promise<ThingRow[]> {
      const wanted = filter?.text ? find(filter.text) : things
      return wanted.map((thing) => {
        const answer = answerFor(thing)
        const row: ThingRow = { thing, state: answer.state }
        if (answer.state === 'measured' || answer.state === 'estimated') {
          row.lastAt = answer.last.at
          if (answer.room) row.roomId = answer.room.id
        } else if (answer.state === 'with-somebody') row.lastAt = answer.last.at
        return row
      })
    },

    whereIs,

    async whoHadIt(text, limit = 5): Promise<Trail> {
      const found = find(text)
      if (found.length === 0) return { state: 'unknown', reason: 'no-such-thing' }
      if (found.length > 1) return { state: 'ask-which', candidates: found }
      const thing = found[0]!
      const all = trailOf(thing.id)
      if (all.length === 0) return { state: 'unknown', reason: 'never-seen' }
      const open = all.filter((s) => !hidden(s))
      if (open.length === 0) return { state: 'unknown', reason: 'not-allowed' }
      const entries: TrailEntry[] = open.slice(0, Math.min(Math.max(1, limit), 20)).map((sighting) => {
        const room = roomOf(sighting.place?.roomId)
        return { sighting, byName: nameOf(sighting.by), ...(room ? { room } : {}) }
      })
      return { state: 'ok', thing, entries, withheld: open.length < all.length }
    },

    async listLandmarks(): Promise<Landmark[]> {
      return demo.anchors.flatMap((a) => {
        const room = roomOf(a.roomId)
        return room && maySee(room) ? [{ id: a.id, name: a.name, at: a.at as unknown as Vec3, room }] : []
      })
    },

    async whereAmI(): Promise<Whereabouts> {
      return options.you ?? { state: 'unknown', reason: 'not-started' }
    },

    checkSighting: check,

    async reportSighting(report) {
      const preview = await check(report)
      if (!preview.ok) return preview
      const sighting: Sighting = {
        id: `s-new-${sightings.length + 1}`, thingId: report.thingId, at: now, by: { kind: 'member', id: me.id }, what: report.what,
        ...(preview.place ? { place: preview.place } : {}), ...(report.note ? { note: report.note } : {}),
      }
      sightings.push(sighting)
      return { ok: true, sighting }
    },

    async startGuide(thingId): Promise<GuideStatus | Refusal> {
      const thing = things.find((t) => t.id === thingId)
      if (!thing) return { ok: false, reason: 'No thing with that id. Use an id from list_things.' }
      const answer = answerFor(thing)
      if (answer.state !== 'measured' && answer.state !== 'estimated') {
        return { ok: false, reason: answer.state === 'with-somebody' ? 'It has no place: somebody has it.' : 'Its place is not known.' }
      }
      const you: Whereabouts = options.you ?? { state: 'unknown', reason: 'not-started' }
      const status: GuideStatus = { ok: true, thing, target: answer.last.place, you, view: 'map', ...(answer.room ? { targetRoom: answer.room } : {}) }
      if (you.state !== 'unknown') status.distance = distance(you.pose.pos, answer.last.place.at)
      options.onScreen?.('guide', status)
      return status
    },

    async stopGuide() {
      options.onScreen?.('stop', null)
      return { ok: true }
    },

    async showOnMap(target) {
      if ('thingId' in target) {
        const thing = things.find((t) => t.id === target.thingId)
        if (!thing) return { ok: false, reason: 'No thing with that id.' }
        const answer = answerFor(thing)
        if (answer.state !== 'measured' && answer.state !== 'estimated') return { ok: false, reason: 'Its place is not known.' }
        options.onScreen?.('map', target)
        return { ok: true, shown: 'thing', ...(answer.room ? { room: answer.room } : {}) }
      }
      const room = roomOf(target.roomId)
      if (!room || !maySee(room)) return { ok: false, reason: 'No room with that id.' }
      options.onScreen?.('map', target)
      return { ok: true, shown: 'room', room }
    },
  }
}

const centre = (room: Room): Vec3 => {
  const n = room.floor.length || 1
  const x = room.floor.reduce((sum, p) => sum + p[0], 0) / n
  const z = room.floor.reduce((sum, p) => sum + p[1], 0) / n
  return [x, 0, z] as unknown as Vec3
}
const radius = (room: Room): number => {
  const c = centre(room) as unknown as number[]
  return Math.max(...room.floor.map((p) => Math.hypot(p[0] - c[0]!, p[1] - c[2]!)))
}
export const distance = (a: Vec3, b: Vec3): number => {
  const p = a as unknown as number[], q = b as unknown as number[]
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!)
}
