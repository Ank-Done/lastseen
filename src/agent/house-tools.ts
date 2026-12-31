// The one door between the agents and the house.
//
// Everything an agent may learn or do goes through a `HouseTools` object. `src/circle` builds one FOR THE
// SIGNED-IN MEMBER (rights, private rooms and expiry are applied inside it, in code, before a result exists),
// and `src/app` fills the parts that are about the screen (the guide, the map, where the phone is).
// `src/agent/actions.ts` wraps it as site actions with JSON Schemas and turns results into text facts.
//
// Rules for whoever implements this:
//  - No method takes "who is asking": the object already belongs to one member. Never accept an id from a caller.
//  - Leave out what this member may not know. Do not return it marked as secret: it must not exist in the result.
//    A thing whose last place is in a room this member may not see answers `unknown / not-allowed`.
//  - Refuse by returning `{ ok: false, reason }`. Throw only when something is really broken: the runtime tells
//    the model that a thrown call "may have happened", and it will not try again.
//  - Results are plain data (JSON). Pictures may be present as ids; the agent layer drops them before a model
//    sees anything, so nothing here has to think about that.
import type { Answer, Member, Place, Pose, Rights, Room, Sighting, Thing, Vec3 } from '../model'

export type Refusal = { ok: false; reason: string }

/** A thing, with what is known about it right now for this member. */
export interface ThingRow {
  thing: Thing
  /** Same as `whereIs` would say, without the details. */
  state: Answer['state']
  roomId?: string
  /** Time of the last sighting this member may know of. */
  lastAt?: number
}

/** One line of the record: who reported what, when, and how the place was measured. A record, not a verdict. */
export interface TrailEntry {
  sighting: Sighting
  /** Name of the member or camera in `sighting.by`, as this member may see it. */
  byName: string
  room?: Room
}
export type Trail =
  | {
      state: 'ok'
      thing: Thing
      /** Newest first. */
      entries: TrailEntry[]
      /** True when the record holds entries this member may not see. Say so; never say what they are. */
      withheld: boolean
    }
  | { state: 'unknown'; reason: 'never-seen' | 'no-such-thing' | 'not-allowed' }
  | { state: 'ask-which'; candidates: Thing[] }

/** A mark (anchor code, or a fixed piece of furniture) with a known place. */
export interface Landmark {
  id: string
  name: string
  at: Vec3
  room?: Room
}

/** Where the person holding this phone is, if anything measured it. */
export type Whereabouts =
  | { state: 'measured' | 'estimated'; pose: Pose; doubt: number; roomId?: string; ageMs: number; how: 'anchor' | 'match' | 'camera' }
  | { state: 'unknown'; reason: 'no-camera' | 'no-anchor-in-view' | 'not-started' }

/** What this member is, and what they may see and do. */
export interface RightsReport {
  member: Pick<Member, 'id' | 'name' | 'rights'>
  /** Access ends by itself at this time. */
  until?: number
  house: { id: string; name: string; demo: boolean }
  /** Rooms this member may know about. */
  rooms: Room[]
  /** True when the house has rooms this member may not see. Never how many, never which. */
  someRoomsHidden: boolean
  mayReportSightings: boolean
  mayRegisterThings: boolean
  /** Pictures never go to the language model unless the person turned this on. */
  picturesToModel: boolean
}

export interface NewSighting {
  /** Id of a registered thing. */
  thingId: string
  what: Sighting['what']
  /** One of these, when the member knows the place. A measured place comes from the camera screens, not from here. */
  roomId?: string
  note?: string
}
/** What would be written, shown to the person before they confirm. */
export interface SightingPreview {
  ok: true
  thing: Thing
  what: Sighting['what']
  byName: string
  room?: Room
  /** A report typed in words is never a measured place: it is stored as `by-hand` with this doubt, or with no place. */
  place?: Place
  note?: string
}

export interface GuideStatus {
  ok: true
  thing: Thing
  /** Where the thing is, as `whereIs` says. */
  target: Place
  targetRoom?: Room
  /** The person's own place, if known. Without it the guide shows the map and the room only. */
  you: Whereabouts
  /** Straight-line metres from the person to the thing; absent when `you` is unknown. */
  distance?: number
  /** Which view is on the screen now. */
  view: 'map' | 'camera'
}

export interface HouseTools {
  /** Role, expiry, visible rooms, and what may be told. */
  myRights(): Promise<RightsReport>

  /** Things this member may know about. `text` filters by name or other names, any language, case and accents ignored. */
  listThings(filter?: { text?: string }): Promise<ThingRow[]>

  /** `thing` is an id, a name or one of the other names. Several matches answer `ask-which`. */
  whereIs(thing: string): Promise<Answer>

  /** The record of sightings, newest first, at most `limit` (default 5, never more than 20). */
  whoHadIt(thing: string, limit?: number): Promise<Trail>

  /** Marks with a known place that this member may see: they are the landmarks used to say a place in words. */
  listLandmarks(): Promise<Landmark[]>

  /** Where the phone is. Reads only; never turns the camera on by itself. */
  whereAmI(): Promise<Whereabouts>

  /** Checks a report and says what would be written. Changes nothing. `reportSighting` calls it first. */
  checkSighting(report: NewSighting): Promise<SightingPreview | Refusal>

  /** Writes a sighting signed by this member. Only after the person confirmed the preview. */
  reportSighting(report: NewSighting): Promise<{ ok: true; sighting: Sighting } | Refusal>

  /** Opens the guide to a thing on the screen (map, or camera when the person allows it). */
  startGuide(thingId: string): Promise<GuideStatus | Refusal>

  /** Closes the guide. */
  stopGuide(): Promise<{ ok: true }>

  /** Turns the house view to a thing or a room and marks it. */
  showOnMap(target: { thingId: string } | { roomId: string }): Promise<{ ok: true; shown: 'thing' | 'room'; room?: Room } | Refusal>
}

export type { Rights }
