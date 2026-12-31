// Sentences made by code from tool results, for the walk without a key (no language model writes them).
// They follow the same wording rules the agents are given: measured, estimated or unknown; doubt; age.
import type { guideFact, rightsFact, thingsFact, trailFact, whereFact } from './facts'

export type Lang = 'en' | 'es'
type Where = ReturnType<typeof whereFact>
type TrailF = ReturnType<typeof trailFact>

const T = {
  en: {
    age: (m: number) => (m < 2 ? 'just now' : m < 90 ? `${m} minutes ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`),
    doubt: (d: number) => (d < 1 ? `within about ${Math.round(d * 100)} cm` : `within about ${d} m`),
    near: (n: { landmark: string; metres: number }) => `, ${n.metres} m from the ${n.landmark}`,
    measured: (thing: string, room: string, near: string, doubt: string, age: string) => `Measured: ${thing} was last seen in the ${room}${near}, ${doubt}, ${age}.`,
    estimated: (thing: string, room: string, near: string, doubt: string, age: string, why: string) => `Estimate only: ${thing} was last seen in the ${room}${near}, ${doubt}, ${age}. Why an estimate: ${why}.`,
    withSomebody: (thing: string, age: string) => `${thing} has no place: its last entry, ${age}, is a member reporting they took it. The record says who.`,
    unknown: { 'never-seen': 'Unknown: it is registered, but nobody has reported it yet.', 'no-such-thing': 'Unknown: no registered thing has that name.', 'not-allowed': 'I may not tell you that.' },
    which: (names: string) => `Which one: ${names}?`,
    noRoom: 'a room without a name',
    rights: (name: string, role: string, rooms: string, hidden: boolean, demo: boolean) => `You are ${name} (${role}). Rooms you may know about: ${rooms}.${hidden ? ' Some rooms are hidden from you; I cannot see them either.' : ''}${demo ? ' This is the demo house: its people, things and times are invented.' : ''}`,
    things: (n: number, names: string) => `${n} registered things: ${names}.`,
    entry: (who: string, did: string, when: string, room: string | null) => `${who} ${did}${room ? ` (${room})` : ''}, ${when}`,
    trail: (thing: string, lines: string, withheld: boolean) => `The record for ${thing}, newest first: ${lines}.${withheld ? ' Some entries are withheld from you.' : ''} This is what was reported, not proof of who has it.`,
    guide: (thing: string, room: string, metres: number | null) => `The guide to ${thing} is open on the map${room ? `, in the ${room}` : ''}.${metres === null ? ' Your own place is not measured yet: point the camera at a wall mark to get an arrow.' : ` About ${metres} m to go.`}`,
    refused: (reason: string) => `Not done: ${reason}`,
    shown: (what: string) => `The map now shows ${what}.`,
  },
  es: {
    age: (m: number) => (m < 2 ? 'ahora mismo' : m < 90 ? `hace ${m} minutos` : m < 2880 ? `hace ${Math.round(m / 60)} horas` : `hace ${Math.round(m / 1440)} días`),
    doubt: (d: number) => (d < 1 ? `con un margen de unos ${Math.round(d * 100)} cm` : `con un margen de unos ${d} m`),
    near: (n: { landmark: string; metres: number }) => `, a ${n.metres} m de: ${n.landmark}`,
    measured: (thing: string, room: string, near: string, doubt: string, age: string) => `Medido: ${thing} se vio por última vez en: ${room}${near}, ${doubt}, ${age}.`,
    estimated: (thing: string, room: string, near: string, doubt: string, age: string, why: string) => `Solo una estimación: ${thing} se vio por última vez en: ${room}${near}, ${doubt}, ${age}. Motivo (del registro, en inglés): ${why}.`,
    withSomebody: (thing: string, age: string) => `${thing} no tiene lugar: su última entrada, ${age}, es de alguien que avisó que se lo llevó. El registro dice quién.`,
    unknown: { 'never-seen': 'No se sabe: está registrado, pero nadie lo ha reportado todavía.', 'no-such-thing': 'No se sabe: ningún objeto registrado tiene ese nombre.', 'not-allowed': 'Eso no te lo puedo decir.' },
    which: (names: string) => `¿Cuál de estos: ${names}?`,
    noRoom: 'un cuarto sin nombre',
    rights: (name: string, role: string, rooms: string, hidden: boolean, demo: boolean) => `Eres ${name} (${role}). Cuartos que puedes conocer: ${rooms}.${hidden ? ' Hay cuartos ocultos para ti; yo tampoco los veo.' : ''}${demo ? ' Esta es la casa de demostración: sus personas, objetos y horas son inventados.' : ''}`,
    things: (n: number, names: string) => `${n} objetos registrados: ${names}.`,
    entry: (who: string, did: string, when: string, room: string | null) => `${who}: ${did}${room ? ` (${room})` : ''}, ${when}`,
    trail: (thing: string, lines: string, withheld: boolean) => `El registro de ${thing}, lo más reciente primero: ${lines}.${withheld ? ' Hay entradas que no puedes ver.' : ''} Es lo que se reportó, no una prueba de quién lo tiene.`,
    guide: (thing: string, room: string, metres: number | null) => `La guía hacia ${thing} está abierta en el mapa${room ? `, en: ${room}` : ''}.${metres === null ? ' Tu propio lugar aún no está medido: apunta la cámara a una marca de pared para ver la flecha.' : ` Faltan unos ${metres} m.`}`,
    refused: (reason: string) => `No se hizo: ${reason}`,
    shown: (what: string) => `El mapa ahora muestra: ${what}.`,
  },
} as const

const DID_ES: Record<string, string> = { 'reported seeing it there': 'avisó que lo vio ahí', 'reported taking it': 'avisó que se lo llevó', 'reported leaving it there': 'avisó que lo dejó ahí' }

export function sayWhere(fact: Where, lang: Lang): string {
  const t = T[lang]
  switch (fact.certainty) {
    case 'measured':
    case 'estimated': {
      const room = fact.place.room?.name ?? t.noRoom
      const near = fact.place.near ? t.near(fact.place.near) : ''
      const doubt = t.doubt(fact.place.doubtMetres), age = t.age(fact.lastSeen.minutesAgo)
      return fact.certainty === 'measured'
        ? t.measured(fact.thing.name, room, near, doubt, age)
        : t.estimated(fact.thing.name, room, near, doubt, age, fact.place.how.replace(/^estimated: /, ''))
    }
    case 'with-somebody': return t.withSomebody(fact.thing.name, t.age(fact.lastSeen.minutesAgo))
    case 'ask-which': return t.which(fact.candidates.map((c) => c.name).join(', '))
    case 'unknown': return t.unknown[fact.reason]
  }
}

export function sayTrail(fact: TrailF, lang: Lang): string {
  const t = T[lang]
  if (fact.record === 'unknown') return t.unknown[fact.reason]
  if (fact.record === 'ask-which') return t.which(fact.candidates.map((c) => c.name).join(', '))
  const lines = fact.entries.map((e) => t.entry(e.who, lang === 'es' ? DID_ES[e.did] ?? e.did : e.did, t.age(e.when.minutesAgo), e.room?.name ?? null)).join('; ')
  return t.trail(fact.thing.name, lines, fact.someEntriesWithheld)
}

export const sayRights = (f: ReturnType<typeof rightsFact>, lang: Lang): string =>
  T[lang].rights(f.you.name, f.you.role, f.rooms.map((r) => r.name).join(', ') || '-', f.someRoomsAreHiddenFromYou, f.house.demo)
export const sayThings = (f: ReturnType<typeof thingsFact>, lang: Lang): string =>
  T[lang].things(f.count, f.things.map((x) => `${x.name} (${x.certainty})`).join(', '))
export const sayGuide = (f: ReturnType<typeof guideFact> | { ok: false; reason: string }, lang: Lang): string =>
  f.ok ? T[lang].guide(f.thing.name, f.targetRoom?.name ?? '', f.metresToGo) : T[lang].refused(f.reason)
export const sayShown = (f: { ok: true; room: string | null } | { ok: false; reason: string }, what: string, lang: Lang): string =>
  f.ok ? T[lang].shown(what) : T[lang].refused(f.reason)
