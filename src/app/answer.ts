// Answers from the log of sightings, with the rights applied before anything is built.
// `src/circle` owns the real rules; this is the same contract in small, so the demo house works on its own.
import { MEASURED_WITHIN } from '../model';
import type { Answer, Member, Place, Room, Sighting, Thing } from '../model';
import type { Anchor } from '../model';
import type { Book, Door, Furniture } from './world';

export const norm = (t: string): string =>
  t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function member(book: Book, id: string): Member | undefined { return book.members.find(m => m.id === id); }

/** May this person know about this room at all? */
export function maySeeRoom(room: Room | undefined, asker: Member | undefined, now = Date.now()): boolean {
  if (!asker) return false;
  if (asker.until !== undefined && asker.until < now) return false;
  if (!room) return asker.rights !== 'guest';
  // A room named for some members is theirs alone: not even the owner of the house is told about it.
  if (room.onlyFor) return room.onlyFor.includes(asker.id);
  return asker.rights !== 'guest';
}

export function maySeeSighting(book: Book, s: Sighting, asker: Member | undefined, now = Date.now()): boolean {
  if (!asker || (asker.until !== undefined && asker.until < now)) return false;
  if (!s.place) return asker.rights !== 'guest' || s.by.id === asker.id;
  return maySeeRoom(book.house.rooms.find(r => r.id === s.place?.roomId), asker, now);
}

/** Every name a thing answers to, in both languages. */
export function namesOf(book: Book, t: Thing): string[] {
  const two = book.thingNames[t.id];
  return [t.name, ...(two ? [two.en, two.es] : []), ...t.otherNames, ...(book.aliases?.[t.id] ?? [])].map(norm).filter(Boolean);
}

export function findThings(book: Book, text: string): Thing[] {
  const q = ` ${norm(text)} `;
  let best = 0; let found: Thing[] = [];
  for (const t of book.things) {
    if (t.retired) continue;
    let score = 0;
    for (const name of namesOf(book, t)) if (q.includes(` ${name} `) || q.includes(` ${name}s `)) score = Math.max(score, name.length);
    if (score > best) { best = score; found = [t]; } else if (score === best && score > 0) found.push(t);
  }
  return found;
}

export const wantsWho = (text: string): boolean => /\b(who|quien|whose|culprit|had|took|tuvo|agarro|tomo|llevo)\b/.test(norm(text));

/** The sightings of one thing this person may know, oldest first. */
export function trail(book: Book, thingId: string, askerId: string, now = Date.now()): Sighting[] {
  const asker = member(book, askerId);
  return book.sightings.filter(s => s.thingId === thingId && maySeeSighting(book, s, asker, now)).sort((a, b) => a.at - b.at);
}

/** When your own house is open its record answers (src/circle): it knows conflicts, clocks in doubt and old places.
 *  The rules below are the same contract in small, and answer for the demo house. */
let record: { book: Book; byText: (text: string) => Answer | undefined; byThing: (thingId: string) => Answer | undefined } | undefined;
export function setRecord(r: typeof record): void { record = r; }

export function answerFor(book: Book, thing: Thing, askerId: string, now = Date.now()): Answer {
  if (record?.book === book) { const told = record.byThing(thing.id); if (told) return told; }
  const asker = member(book, askerId);
  const all = book.sightings.filter(s => s.thingId === thing.id).sort((a, b) => a.at - b.at);
  const last = all[all.length - 1];
  if (!last) return { state: 'unknown', reason: 'never-seen' };
  // If the newest entry is hidden, an older visible one would be a lie about where it is now.
  if (!maySeeSighting(book, last, asker, now)) return { state: 'unknown', reason: 'not-allowed' };
  const ageMs = now - last.at;
  if (last.what === 'took' || !last.place) return { state: 'with-somebody', thing, last, ageMs };
  const place: Place = last.place;
  return {
    state: place.doubt <= MEASURED_WITHIN ? 'measured' : 'estimated',
    thing, last: { ...last, place }, room: book.house.rooms.find(r => r.id === place.roomId), ageMs,
  };
}

export function whereIs(book: Book, text: string, askerId: string, now = Date.now()): Answer {
  if (record?.book === book) { const told = record.byText(text); if (told) return told; }
  const found = findThings(book, text);
  if (found.length === 0) return { state: 'unknown', reason: 'no-such-thing' };
  if (found.length > 1) return { state: 'ask-which', candidates: found };
  return answerFor(book, found[0] as Thing, askerId, now);
}

/** The last member who reported having or placing the thing. A record, not a verdict. */
export function whoHadItLast(book: Book, thingId: string, askerId: string, now = Date.now()): Sighting | undefined {
  const t = trail(book, thingId, askerId, now);
  for (let i = t.length - 1; i >= 0; i--) {
    const s = t[i] as Sighting;
    if (s.by.kind === 'member' && (s.what === 'took' || s.what === 'left')) return s;
  }
  return undefined;
}

/** The newest visible place of every thing, for drawing the house. */
export function currentPlaces(book: Book, askerId: string, now = Date.now()): { thing: Thing; answer: Answer }[] {
  return book.things.filter(t => !t.retired).map(thing => ({ thing, answer: answerFor(book, thing, askerId, now) }));
}

/** How far a point on the floor is from a room: 0 inside it. */
function gapTo(room: Room, x: number, z: number): number {
  let inside = false, best = Infinity; const f = room.floor;
  for (let i = 0, j = f.length - 1; i < f.length; j = i++) {
    const a = f[i] as [number, number], b = f[j] as [number, number];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = len2 ? Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (a[0] + (b[0] - a[0]) * t), z - (a[1] + (b[1] - a[1]) * t)));
  }
  return inside ? 0 : best;
}

/** The parts of the house this person may be shown. A room that is not theirs to know is not drawn at all,
 *  and neither is anything that would give its shape away: its furniture, its marks, the doors in its walls. */
export function seenParts(book: Book, askerId: string, now = Date.now()): { rooms: Room[]; furniture: Furniture[]; doors: Door[]; anchors: Anchor[] } {
  const asker = member(book, askerId);
  const rooms = book.house.rooms.filter(r => maySeeRoom(r, asker, now));
  if (rooms.length === book.house.rooms.length) return { rooms, furniture: book.furniture, doors: book.doors, anchors: book.house.anchors };
  const ids = new Set(rooms.map(r => r.id));
  const hidden = book.house.rooms.filter(r => !ids.has(r.id));
  const mine = (x: number, z: number): boolean => rooms.some(r => gapTo(r, x, z) < 0.3) && !hidden.some(r => gapTo(r, x, z) < 0.05);
  return {
    rooms,
    furniture: book.furniture.filter(f => ids.has(f.roomId)),
    doors: book.doors.filter(d => mine(d.at[0], d.at[1])),
    anchors: book.house.anchors.filter(a => !a.pose || mine(a.pose.pos[0], a.pose.pos[2])),
  };
}
