// Your own house lives in src/circle: a signed record in this device's database, read through the gate.
// The screens keep working on a `Book`; here that book is filled from `house.view()` and every change made on a
// screen is written back as signed entries. The demo house never comes through here: it is made by code and
// kept nowhere.
import type { Answer, Anchor, Pose, Room, Sighting, Thing } from '../model';
import type { HouseTools } from '../agent/house-tools';
import { openHome, StoreFull, toolsFor } from '../circle';
import type { Home, House, Note, ScreenTools, Told } from '../circle';
import { tr } from './i18n';
import { linkMaker, linkUp, noteFull, watch } from './share';
import type { Book } from './world';

const KEY = 'lastseen.house';
let home: Home | undefined; let house: House | undefined; let book: Book | undefined;
let onSynced: (() => void) | undefined;
/** What the record held when the book was last filled, to tell what a screen changed since. */
let known = { rooms: new Map<string, string>(), anchors: new Map<string, string>(), things: new Map<string, string>(), sightings: new Set<string>(), myName: '' };

export const ownId = (): string | undefined => { try { return localStorage.getItem(KEY) ?? undefined; } catch { return undefined; } };
export const ownHouse = (): House | undefined => house;
export const ownOpen = (): boolean => !!house;

export async function theHome(): Promise<Home> { return (home ??= await openHome()); }

function fill(target: Book, h: House): void {
  const v = h.view();
  Object.assign(target.house, { id: h.id, name: v.house.name, rooms: v.house.rooms.map(r => ({ ...r })), anchors: v.house.anchors.map(a => ({ ...a })), scan: v.house.scan });
  target.things = v.things.map(t => ({ ...t }));
  target.members = v.members.map(m => ({ ...m }));
  // The key of a report on screen is its entry in the record: the id inside it is chosen by its reporter, and two
  // reporters may have chosen the same one. Both are then shown, neither hides the other.
  target.sightings = v.sightings.filter(s => !s.retracted).map(s => ({ ...s.sighting, id: s.entryId, at: s.when }));
  target.cameras = v.cameras.map(c => ({ id: c.id, name: { en: c.name, es: c.name }, roomId: c.roomId ?? '', at: [0, 0, 0] }));
  target.meId = h.myId;
  known = {
    rooms: new Map(target.house.rooms.map(r => [r.id, JSON.stringify(r)])), anchors: new Map(target.house.anchors.map(a => [a.id, JSON.stringify(a)])),
    things: new Map(target.things.map(t => [t.id, JSON.stringify(t)])), sightings: new Set(target.sightings.map(s => s.id)),
    myName: v.me?.name ?? '',
  };
}

const emptyOwn = (): Book => ({ house: { id: '', name: '', rooms: [], anchors: [], scan: { keyframes: [] } }, roomNames: {}, thingNames: {}, furniture: [], doors: [], cameras: [], members: [], things: [], sightings: [], meId: '' });

/** Opens the house kept on this device, if there is one. */
export async function openStored(synced: () => void): Promise<Book | undefined> {
  const id = ownId(); if (!id) return undefined;
  onSynced = synced;
  try {
    return take(await (await theHome()).open(id));
  } catch (e) { console.warn('the stored house did not open', e); house = undefined; return undefined; }
}

export async function createOwn(name: string, myName: string, synced: () => void): Promise<Book> {
  const h = await (await theHome()).createHouse({ name, me: { name: myName, colour: '#c2187a' } });
  onSynced = synced;
  return take(h);
}

/** Makes `h` the house of this device's screens. */
function take(h: House): Book {
  try { localStorage.setItem(KEY, h.id); } catch { /* it opens from the list of houses next time */ }
  house = h; const b = book = emptyOwn(); fill(b, h);
  h.on('change', () => { if (!busy && book === b && house === h) { fill(b, h); onSynced?.(); } });
  watch(h);
  return b;
}

/** Answers an invitation. `onCode`: the six digits to read to the owner while waiting for their yes. */
export async function joinOwn(invitation: string, myName: string, colour: string, onCode: (code: string) => void, synced: () => void): Promise<Book> {
  const make = await linkMaker();
  const h = await (await theHome()).join(invitation, { name: myName, colour }, make(), { onCode });
  onSynced = synced;
  const b = take(h);
  await linkUp(h);
  return b;
}

/** A file with everything of this house on this device, this device's keys included, under a passphrase. */
export async function backupOwn(passphrase: string): Promise<Blob> {
  if (!house) throw new Error('no house is open');
  return (await theHome()).backup(house.id, passphrase);
}
/** Brings a backup onto this device and makes it the house of the screens (after a reload). */
export async function restoreOwn(file: Blob, passphrase: string): Promise<string> {
  const h = await (await theHome()).restore(file, passphrase);
  try { localStorage.setItem(KEY, h.id); } catch { /* it is in the list of houses */ }
  return h.name;
}
/** The houses kept on this device. */
export async function housesHere(): Promise<{ id: string; name: string; open: boolean }[]> {
  try { return (await (await theHome()).houses()).map(x => ({ id: x.id, name: x.name, open: x.id === house?.id })); } catch { return []; }
}
/** Chooses which house the screens show. The page starts again, so the live link is made once. */
export function pickHouse(id: string): void { try { localStorage.setItem(KEY, id); } catch { /* nothing to remember with */ } location.reload(); }
/** Frees room by dropping pictures nobody needs to find a thing. Answers bytes freed. */
export async function makeRoom(bytes = 30e6): Promise<number> { return house ? house.makeRoom(bytes) : 0; }

export async function deleteOwn(): Promise<void> {
  const id = ownId(); if (!id) return;
  await (await theHome()).deleteHouse(id);
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  house = undefined; book = undefined;
}

export async function diskUse(): Promise<string | undefined> {
  try { const u = (await (await theHome()).usage()) as { used?: number; bytes?: number }; const b = u.used ?? u.bytes; return b === undefined ? undefined : `${(b / 1e6).toFixed(1)} MB`; } catch { return undefined; }
}

async function blobOf(picture: string | undefined): Promise<Blob | undefined> {
  if (!picture || !/^(data|blob):/.test(picture)) return undefined;
  try { return await (await fetch(picture)).blob(); } catch { return undefined; }
}

let busy = false; let again = false; let last: Promise<void> = Promise.resolve();
/** Writes what the screens changed in the book since it was filled. Runs one at a time; changes made meanwhile are picked up. */
export function push(): Promise<void> {
  if (!house || !book) return Promise.resolve();
  if (busy) { again = true; return last; }
  busy = true;
  last = (async () => {
    const h = house as House, b = book as Book; let failed: unknown;
    try {
      do {
        again = false;
        const mine = h.view().me;
        if (mine) { const typed = b.members.find(m => m.id === h.myId)?.name ?? ''; if (typed && typed !== known.myName) { known.myName = typed; await h.setMember(h.myId, { name: typed }); } }
        for (const r of [...b.house.rooms] as Room[]) if (known.rooms.get(r.id) !== JSON.stringify(r)) { known.rooms.set(r.id, JSON.stringify(r)); await h.putRoom(r); }
        for (const id of [...known.rooms.keys()]) if (!b.house.rooms.some(r => r.id === id)) { known.rooms.delete(id); await h.removeRoom(id); }
        for (const a of [...b.house.anchors] as Anchor[]) if (known.anchors.get(a.id) !== JSON.stringify(a)) { known.anchors.set(a.id, JSON.stringify(a)); await h.putAnchor(a); }
        for (const id of [...known.anchors.keys()]) if (!b.house.anchors.some(a => a.id === id)) { known.anchors.delete(id); await h.removeAnchor(id); }
        for (const t of [...b.things] as Thing[]) {
          const was = known.things.get(t.id); if (was === JSON.stringify(t)) continue;
          known.things.set(t.id, JSON.stringify(t));
          if (t.retired) { if (was) await h.retireThing(t.id); } else await h.putThing({ ...t, picture: undefined });
        }
        for (const s of [...b.sightings] as Sighting[]) if (!known.sightings.has(s.id)) {
          known.sightings.add(s.id);
          const picture = await blobOf(s.picture); const report = { id: s.id, thingId: s.thingId, what: s.what, place: s.place, note: s.note };
          // No room for the picture: the report itself is small and is still written, and the person is told.
          try { await h.report({ ...report, picture }); } catch (e) { if (!(e instanceof StoreFull) || !picture) throw e; noteFull(); await h.report(report); }
        }
        for (const id of [...known.sightings]) if (!b.sightings.some(s => s.id === id)) { known.sightings.delete(id); await h.correct(id); }
      } while (again);
    } catch (e) { failed = e; console.warn('the record refused a change', e); if (e instanceof StoreFull) noteFull(); }
    busy = false;
    fill(b, h); onSynced?.();
    if (failed && !(failed instanceof StoreFull)) { lastTrouble = failed instanceof Error ? failed.message : String(failed); onSynced?.(); }
  })();
  return last;
}
/** Reads the book again from the house, after the house itself changed something (a guest's rooms). */
export function refill(): void { if (house && book) { fill(book, house); onSynced?.(); } }

/** The sentence of the last change the record refused (for example: no room left for pictures), once. */
let lastTrouble: string | undefined;
export const takeTrouble = (): string | undefined => { const t = lastTrouble; lastTrouble = undefined; return t; };

/** Keeps a scan file with the house. Without `bytes`, only how the kept file is fitted changes. */
export async function keepScan(bytes: Uint8Array | undefined, kind: 'glb' | 'ply' | 'obj', pose: Pose, scale: number): Promise<void> {
  if (!house) throw new Error('no house is open');
  const blob = bytes ?? house.view().house.scan.mesh?.blob; if (!blob) throw new Error('no scan to keep');
  try { await house.setScan({ mesh: { blob, kind, pose, scale } }); } catch (e) { if (e instanceof StoreFull) noteFull(); throw e; }
}
export async function dropScan(): Promise<void> { await house?.setScan({ mesh: null }); }
/** The scan kept with the open house: how it is fitted, and its bytes when asked for. */
export async function scanFile(): Promise<{ id: string; kind: 'glb' | 'ply' | 'obj'; pose: Pose; scale: number; bytes: () => Promise<ArrayBuffer | undefined> } | undefined> {
  const h = house; const m = h?.view().house.scan.mesh; if (!h || !m) return undefined;
  return { id: m.blob, kind: m.kind, pose: m.pose, scale: m.scale, bytes: async () => { try { return await (await h.picture(m.blob))?.arrayBuffer(); } catch { return undefined; } } };
}

/** The answer of the record itself: it understands more names than the small copy and says what an honest sentence needs. */
export function ask(text: string): Told | undefined { return house?.whereIs(text); }
export function askThing(thingId: string): Told | undefined { return house?.whereIsThing(thingId); }

const pictures = new Map<string, Promise<string | undefined>>();
/** A stored picture as an address the page can show. */
export function pictureUrl(id: string): Promise<string | undefined> {
  let p = pictures.get(id);
  if (!p) { p = (async () => { const blob = await house?.picture(id); return blob ? URL.createObjectURL(blob) : undefined; })().catch(() => undefined); pictures.set(id, p); }
  return p;
}

/** The bytes of a stored picture. */
export async function pictureBlob(id: string): Promise<Blob | undefined> { try { return (await house?.picture(id)) ?? undefined; } catch { return undefined; } }

export function whoCanSee(roomId: string): string[] | undefined { try { return house?.whoCanSee(roomId).map(m => m.name); } catch { return undefined; } }

export function ownTools(screen: ScreenTools, picturesToModel: () => boolean): HouseTools | undefined {
  return house ? toolsFor(house, screen, { picturesToModel }) : undefined;
}

/** What the record adds to a plain answer, in words. */
export function noteWords(a: Answer): string[] {
  const told = a as Partial<Told>; const out: string[] = [];
  for (const n of (told.notes ?? []) as Note[]) {
    if (n === 'conflict') out.push(tr('Another report from nearly the same moment names another place, so this one counts as estimated.', 'Otro aviso de casi el mismo momento dice otro lugar, así que este cuenta como estimado.'));
    else if (n === 'clock-doubt') out.push(tr('The clock of the phone that reported it disagrees with the others; the age may be off.', 'El reloj del celular que avisó no coincide con los demás; la antigüedad puede estar mal.'));
    else if (n === 'seen-since-without-place') out.push(tr('Somebody reported it again after this, without a place.', 'Alguien volvió a avisar después de esto, sin lugar.'));
    else if (n === 'place-withheld') {
      const w = told.withheld as { by?: { name?: string }; what?: string } | undefined;
      out.push(tr(`It is yours, and its latest report${w?.by?.name ? `, by ${w.by.name},` : ''} is in a place you may not know.`, `Es tuya, y su último aviso${w?.by?.name ? `, de ${w.by.name},` : ''} está en un lugar que no te corresponde saber.`));
    }
  }
  return out;
}
