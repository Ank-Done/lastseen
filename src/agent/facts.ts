// What a language model is allowed to read.
//
// Every function here builds a NEW object from named fields. Nothing is spread, so a field that the house adds
// later (a picture id, a key, a pose) cannot reach a model by accident: it has to be written down here first.
// Pictures never appear. Coordinates never appear: a place is said as a room, a landmark, a height and a doubt.
import type { Answer, Place, Room, Sighting, Thing } from '../model'
import type { GuideStatus, Landmark, RightsReport, SightingPreview, ThingRow, Trail, Whereabouts } from './house-tools'
import { distance } from './fake-house'

const round1 = (n: number): number => Math.round(n * 10) / 10

/** How the place was found out, in plain words the agent may repeat. */
export const HOW_WORDS: Record<Place['how'], string> = {
  'label-and-anchor': 'measured: a camera read the label of the thing and a wall mark in the same picture',
  'label-and-match': 'measured: a camera read the label of the thing and matched the picture to the scan of the house',
  'marked-in-photo': 'estimated: a person marked the thing in a photo that was matched to the scan',
  camera: 'estimated: a fixed camera saw something that looks like it',
  'by-hand': 'estimated: a person said which room, nothing was measured',
}

export interface AgeFact { minutesAgo: number; at: string; words: string }
export const ageFact = (at: number, now: number): AgeFact => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  const words = minutes < 2 ? 'just now'
    : minutes < 90 ? `${minutes} minutes ago`
    : minutes < 48 * 60 ? `${Math.round(minutes / 60)} hours ago`
    : `${Math.round(minutes / 1440)} days ago`
  return { minutesAgo: minutes, at: new Date(at).toISOString(), words }
}

const thingFact = (t: Thing) => ({ id: t.id, name: t.name, otherNames: t.otherNames.slice(0, 6) })
const roomFact = (r?: Room) => (r ? { id: r.id, name: r.name } : null)

const nearest = (place: Place, landmarks: Landmark[]) => {
  let best: { name: string; metres: number } | null = null
  for (const mark of landmarks) {
    const metres = distance(mark.at, place.at)
    if (!best || metres < best.metres) best = { name: mark.name, metres }
  }
  return best && best.metres <= 3 ? { landmark: best.name, metres: round1(best.metres) } : null
}

const placeFact = (place: Place, room: Room | undefined, landmarks: Landmark[], you: Whereabouts) => ({
  room: roomFact(room),
  near: nearest(place, landmarks),
  heightAboveFloorMetres: round1(place.at[1]),
  doubtMetres: round1(place.doubt),
  how: HOW_WORDS[place.how],
  fromYou: you.state === 'unknown'
    ? null
    : { metres: round1(distance(you.pose.pos, place.at)), sameRoom: !!room && you.roomId === room.id, yourPlaceIs: you.state },
})

const WHY: Record<'never-seen' | 'no-such-thing' | 'not-allowed', string> = {
  'never-seen': 'It is registered, but nobody and no camera has reported it yet.',
  'no-such-thing': 'No registered thing has that name. Offer the names from list_things.',
  'not-allowed': 'This member may not be told. Say only that you may not tell; give no hint of a room or a person.',
}

export function whereFact(answer: Answer, landmarks: Landmark[], you: Whereabouts, now: number) {
  switch (answer.state) {
    case 'measured':
    case 'estimated':
      return {
        certainty: answer.state, thing: thingFact(answer.thing),
        place: placeFact(answer.last.place, answer.room, landmarks, you),
        lastSeen: ageFact(answer.last.at, now), reportedBy: answer.last.by.kind,
      }
    case 'with-somebody':
      return {
        certainty: 'with-somebody' as const, thing: thingFact(answer.thing), place: null,
        lastSeen: ageFact(answer.last.at, now), reportedBy: answer.last.by.kind,
        next: 'Its last entry is that a member took it or reported it without a place. Call who_had_it for who and when.',
      }
    case 'ask-which':
      return { certainty: 'ask-which' as const, candidates: answer.candidates.slice(0, 8).map(thingFact), next: 'Ask the visitor which one, then call again with its id.' }
    case 'unknown':
      return { certainty: 'unknown' as const, reason: answer.reason, meaning: WHY[answer.reason] }
  }
}

const WHAT: Record<Sighting['what'], string> = {
  seen: 'reported seeing it there',
  took: 'reported taking it',
  left: 'reported leaving it there',
}

export function trailFact(trail: Trail, now: number) {
  if (trail.state === 'unknown') return { record: 'unknown' as const, reason: trail.reason, meaning: WHY[trail.reason] }
  if (trail.state === 'ask-which') return { record: 'ask-which' as const, candidates: trail.candidates.slice(0, 8).map(thingFact) }
  return {
    record: 'ok' as const, thing: thingFact(trail.thing),
    entries: trail.entries.map((entry) => ({
      who: entry.byName, whoIs: entry.sighting.by.kind, did: WHAT[entry.sighting.what],
      when: ageFact(entry.sighting.at, now), room: roomFact(entry.room),
      how: entry.sighting.place ? HOW_WORDS[entry.sighting.place.how] : null,
      note: entry.sighting.note ? entry.sighting.note.slice(0, 200) : null,
    })),
    someEntriesWithheld: trail.withheld,
    reading: 'Newest first. This is a record of what members and cameras reported, not proof of who has it or who lost it. Say "the record says", never "X lost it".',
  }
}

export const rightsFact = (r: RightsReport) => ({
  you: { name: r.member.name, role: r.member.rights, accessEnds: r.until ? new Date(r.until).toISOString() : null },
  house: { name: r.house.name, demo: r.house.demo },
  rooms: r.rooms.map((room) => ({ id: room.id, name: room.name })),
  someRoomsAreHiddenFromYou: r.someRoomsHidden,
  mayReportSightings: r.mayReportSightings, mayRegisterThings: r.mayRegisterThings,
  picturesGoToTheModel: r.picturesToModel,
  ...(r.house.demo ? { notice: 'This is the demo house. Its people, things and times are invented. Say so.' } : {}),
})

export const thingsFact = (rows: ThingRow[], rooms: Room[], now: number, demo: boolean) => ({
  count: rows.length,
  things: rows.slice(0, 60).map((row) => ({
    ...thingFact(row.thing), certainty: row.state,
    room: roomFact(rooms.find((r) => r.id === row.roomId)),
    lastSeen: row.lastAt === undefined ? null : ageFact(row.lastAt, now).words,
  })),
  ...(demo ? { notice: 'Demo house: invented data.' } : {}),
})

export const landmarksFact = (marks: Landmark[]) => ({ landmarks: marks.slice(0, 60).map((m) => ({ name: m.name, room: roomFact(m.room) })) })

export const youFact = (you: Whereabouts, rooms: Room[]) => you.state === 'unknown'
  ? { yourPlace: 'unknown' as const, reason: you.reason, meaning: 'The phone has not measured where it is. Open the guide and point the camera at a wall mark.' }
  : { yourPlace: you.state, room: roomFact(rooms.find((r) => r.id === you.roomId)), doubtMetres: round1(you.doubt), secondsAgo: Math.round(you.ageMs / 1000), how: you.how }

export const guideFact = (g: GuideStatus) => ({
  ok: true as const, guideOpen: true, view: g.view, thing: { id: g.thing.id, name: g.thing.name },
  targetRoom: roomFact(g.targetRoom), targetDoubtMetres: round1(g.target.doubt), targetHow: HOW_WORDS[g.target.how],
  yourPlace: g.you.state, metresToGo: g.distance === undefined ? null : round1(g.distance),
  next: g.you.state === 'unknown'
    ? 'The guide shows the map and the room. Tell the visitor to point the camera at a wall mark so the arrow can start.'
    : 'The guide is on the screen and turns as the visitor walks.',
})

export const previewFact = (p: SightingPreview) => ({
  thing: p.thing.name, what: WHAT[p.what], signedBy: p.byName, room: p.room?.name ?? null,
  storedAs: p.place ? HOW_WORDS[p.place.how] : 'no place: only who has it', note: p.note ?? null,
})

export const ABOUT = {
  name: 'Lastseen',
  what: 'A site that remembers where things were last seen in a house. Labels with codes, wall marks and a scan of the rooms give a measured place; a report in words gives an estimate. It keeps a signed record of who reported what, and guides a person to the thing.',
  howItSaysThings: 'Every answer says measured, estimated or unknown, how old it is, and how the place was found out.',
  privacy: 'A home stays on its owner\'s devices. Pictures are not sent to a language model. Other sites cannot ask about a home: they can ask only about the demo house, whose data is invented.',
  whatOtherSitesMayAsk: ['what Lastseen is', 'what is in the demo house and where it was last seen'],
  page: './',
}
