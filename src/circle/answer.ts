// Answers, from a view that the gate already cut down. Pure functions: the same view and question give the same answer.
// Nothing here can leak, because nothing here can reach what the asker may not see.

import type { Answer, How, Member, Place, Sighting, Thing } from '../model'
import { MEASURED_WITHIN } from '../model'
import type { Camera } from './entries'
import type { Seen, View, Withheld } from './gate'
import { candidates, pick } from './names'

export interface Rules {
  /** Two sightings closer in time than this that disagree about the place are a conflict, not a move. */
  conflictWindowMs: number
  /** After this a place is no longer called measured, and the answer says that it is old. */
  oldAfterMs: number
}
export const RULES: Rules = { conflictWindowMs: 120_000, oldAfterMs: 3 * 24 * 3600_000 }

export type Note =
  /** The place is older than `oldAfterMs`. */
  | 'old'
  /** Another report from nearly the same moment names another place; `rivals` holds it. */
  | 'conflict'
  /** The reporter's clock disagrees with the others; the age may be off. */
  | 'clock-doubt'
  /** Somebody typed the place; nothing measured it. */
  | 'by-hand'
  /** Somebody reported the thing after this, without a place. */
  | 'seen-since-without-place'
  /** The thing is the asker's, and its latest report is at a place the asker may not know. Who and when are in `withheld`. */
  | 'place-withheld'
  /** The house is a demo house: its data is made up. */
  | 'demo'

/** The model's Answer, plus what an honest sentence needs. */
export type Told = Answer & {
  notes: Note[]
  /** with-somebody: who says they have it. measured/estimated: who reported it (or whose camera). */
  who?: Member
  camera?: Camera
  /** conflict: the reports that disagree with the one chosen. */
  rivals?: Seen[]
  withheld?: Withheld
}

const RANK: Record<How, number> = { 'label-and-anchor': 0, 'label-and-match': 1, 'marked-in-photo': 2, camera: 3, 'by-hand': 4 }
const dist = (a: Place, b: Place): number => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2])
type Placed = Seen & { sighting: Sighting & { place: Place } }
const placed = (s: Seen): s is Placed => !!s.sighting.place

const live = (view: View, thingId: string): Seen[] => view.sightings.filter((s) => s.sighting.thingId === thingId && !s.retracted)
const demo = (view: View): Note[] => (view.house.demo ? ['demo'] : [])

export function whereIsThing(view: View, thing: Thing, rules: Rules = RULES): Told {
  if (!view.me) return { state: 'unknown', reason: 'not-allowed', notes: [] }
  const list = live(view, thing.id)
  const hidden = view.withheld.find((w) => w.thingId === thing.id)
  if (hidden && (!list[0] || hidden.order > list[0].order)) {
    return { state: 'unknown', reason: 'not-allowed', notes: ['place-withheld', ...demo(view)], withheld: hidden, ...(hidden.by ? { who: hidden.by } : {}) }
  }
  const notes: Note[] = demo(view)
  // The newest report that says where the thing is: a place, or a person who took it.
  let top: Seen | undefined
  for (const s of list) {
    if (s.sighting.what === 'took' || placed(s)) { top = s; break }
    if (!notes.includes('seen-since-without-place')) notes.push('seen-since-without-place')
  }
  if (!top) return { state: 'unknown', reason: 'never-seen', notes }
  if (top.clockDoubt) notes.push('clock-doubt')
  const ageMs = Math.max(0, view.now - top.when)

  if (top.sighting.what === 'took') {
    if (ageMs > rules.oldAfterMs) notes.push('old')
    return { state: 'with-somebody', thing, last: top.sighting, ageMs, notes, ...(top.by ? { who: top.by } : {}) }
  }

  let best = top as Placed
  // Reports from nearly the same moment that cannot both be right, by people who had not seen each other's report:
  // the better measurement wins, and we say that they disagree. (Somebody who had seen the other report and names
  // another place is saying that the thing moved.)
  const news = (a: Seen, b: Seen): boolean => a.logged > b.knew
  const rivals = list.filter((s): s is Placed =>
    s !== top && news(s, top) && news(top, s) && placed(s) && s.sighting.what !== 'took' && Math.abs(s.when - top.when) <= rules.conflictWindowMs &&
    dist(s.sighting.place, best.sighting.place) > s.sighting.place.doubt + best.sighting.place.doubt)
  if (rivals.length) {
    notes.push('conflict')
    for (const r of rivals) {
      const a = r.sighting.place, b = best.sighting.place
      if (RANK[a.how] < RANK[b.how] || (RANK[a.how] === RANK[b.how] && a.doubt < b.doubt)) best = r
    }
  }
  const place = best.sighting.place
  const age = Math.max(0, view.now - best.when)
  const old = age > rules.oldAfterMs
  if (old) notes.push('old')
  if (place.how === 'by-hand') notes.push('by-hand')
  const measured = place.doubt <= MEASURED_WITHIN && place.how !== 'by-hand' && !old && !rivals.length && !best.clockDoubt
  const others = rivals.length ? [top as Placed, ...rivals].filter((r) => r !== best) : []
  return {
    state: measured ? 'measured' : 'estimated', thing, last: best.sighting, ageMs: age, notes,
    ...(best.room ? { room: best.room } : {}), ...(best.by ? { who: best.by } : {}), ...(best.camera ? { camera: best.camera } : {}),
    ...(others.length ? { rivals: others } : {}),
  }
}

/** "Where are my keys?" in the words of the person. Several things that fit give `ask-which`; none gives `no-such-thing`. */
export function whereIs(view: View, text: string, rules: Rules = RULES): Told {
  if (!view.me) return { state: 'unknown', reason: 'not-allowed', notes: [] }
  const { one, several } = pick(candidates(text, view.things, view.members, view.me.id))
  if (several) return { state: 'ask-which', candidates: several, notes: demo(view) }
  if (!one) return { state: 'unknown', reason: 'no-such-thing', notes: demo(view) }
  return whereIsThing(view, one, rules)
}

export type TrailStep =
  | { kind: 'sighting'; seen: Seen; ageMs: number }
  /** Only in the trail of the asker's own thing: a report whose place they may not know. */
  | { kind: 'withheld'; withheld: Withheld; ageMs: number }

/** Everything the asker may know about a thing, newest first. Withdrawn reports stay in, marked. */
export function trail(view: View, thingId: string): TrailStep[] {
  if (!view.me) return []
  const steps: (TrailStep & { order: number })[] = view.sightings.filter((s) => s.sighting.thingId === thingId)
    .map((seen) => ({ kind: 'sighting' as const, seen, ageMs: Math.max(0, view.now - seen.when), order: seen.order }))
  for (const w of view.withheld) if (w.thingId === thingId) steps.push({ kind: 'withheld', withheld: w, ageMs: Math.max(0, view.now - w.when), order: w.order })
  return steps.sort((a, b) => b.order - a.order).map(({ order: _order, ...step }) => step as TrailStep)
}

export const DISCLAIMER = 'This is what was logged, not proof of who moved it. A thing can be moved without anybody reporting it.'

export type LastHad =
  /** Somebody said "I took it" or "I put it there". `since`: later reports by others who only saw it. */
  | { state: 'known'; holder: Member; basis: 'took' | 'left'; step: TrailStep; ageMs: number; since: TrailStep[]; disclaimer: string }
  /** Nobody said they had it. This is only who reported seeing it last (a member, or a camera). */
  | { state: 'only-reported'; reporter?: Member; camera?: Camera; step: TrailStep; ageMs: number; disclaimer: string }
  | { state: 'unknown'; reason: 'never-seen' | 'no-such-thing' | 'not-allowed' }

/** The last person who was logged with the thing. A record, not a verdict: it says so itself. */
export function whoHadItLast(view: View, thingId: string): LastHad {
  if (!view.me) return { state: 'unknown', reason: 'not-allowed' }
  if (!view.things.some((t) => t.id === thingId)) return { state: 'unknown', reason: 'no-such-thing' }
  const steps = trail(view, thingId).filter((s) => s.kind === 'withheld' || !s.seen.retracted)
  if (steps.length === 0) return { state: 'unknown', reason: 'never-seen' }
  const whatOf = (s: TrailStep): Sighting['what'] => (s.kind === 'withheld' ? s.withheld.what : s.seen.sighting.what)
  const byOf = (s: TrailStep): Member | undefined => (s.kind === 'withheld' ? s.withheld.by : s.seen.camera ? undefined : s.seen.by)
  const i = steps.findIndex((s) => whatOf(s) !== 'seen' && byOf(s))
  if (i >= 0) {
    const step = steps[i]!
    return { state: 'known', holder: byOf(step)!, basis: whatOf(step) as 'took' | 'left', step, ageMs: step.ageMs, since: steps.slice(0, i), disclaimer: DISCLAIMER }
  }
  const step = steps[0]!
  const reporter = byOf(step)
  const camera = step.kind === 'sighting' ? step.seen.camera : undefined
  return { state: 'only-reported', step, ageMs: step.ageMs, disclaimer: DISCLAIMER, ...(reporter ? { reporter } : {}), ...(camera ? { camera } : {}) }
}
