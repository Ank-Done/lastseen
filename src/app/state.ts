// What the screens share: which house is open, who is looking, and what is being looked for.
import type { Answer, Member, Sighting, Thing, Vec3 } from '../model';
import { setRecord } from './answer';
import { makeDemo } from './demo';
import { ask, askThing, createOwn, deleteOwn, joinOwn, openStored, ownId, push } from './own';
import type { Book } from './world';
import type { Person } from './words';

export interface Focus { thing: Thing; answer: Answer; sighting?: Sighting }

type Listener = () => void;
const listeners = new Set<Listener>();
export const onChange = (f: Listener): (() => void) => { listeners.add(f); return () => listeners.delete(f); };
export const changed = (): void => { for (const f of [...listeners]) f(); };

export const app = {
  book: makeDemo() as Book,
  /** What the last question was about; the 3D view and the map show it. */
  focus: undefined as Focus | undefined,
  /** Where the person stands while being guided. Lives only in memory, never in the log. */
  person: { at: [1, 0.8], heading: 0 } as Person,
  demo: true,
};

export const me = (): Member => app.book.members.find(m => m.id === app.book.meId) ?? (app.book.members[0] as Member);

/** Writes what a screen changed in your own house into its record. The demo house is never written anywhere. */
export function saveOwn(): void { if (!app.demo) void push(); }

export function openDemo(): void { setRecord(undefined); app.book = makeDemo(); app.demo = true; app.focus = undefined; app.person = { at: [1, 0.8], heading: 0 }; changed(); }

let own: Book | undefined;
function show(book: Book): void {
  own = book; app.book = book; app.demo = false; app.focus = undefined;
  setRecord({ book, byText: text => ask(text), byThing: id => askThing(id) });
  const first = book.house.rooms[0]?.floor[0];
  app.person = { at: first ? [first[0] + 0.5, first[1] + 0.5] : [0, 0], heading: 0 };
  changed();
}

/** Looks for a house kept on this device. Called once, when the page starts. */
export async function findOwn(): Promise<boolean> { own = await openStored(changed); return !!own; }
/** Shows your own house, if this device has one. */
export function openOwn(): boolean { if (!own) return false; show(own); return true; }
export async function startOwn(houseName: string, myName: string): Promise<void> { show(await createOwn(houseName, myName, changed)); }
/** Answers an invitation and shows the house once its owner said yes. */
export async function joinHouse(invitation: string, myName: string, colour: string, onCode: (code: string) => void): Promise<void> { show(await joinOwn(invitation, myName, colour, onCode, changed)); }
export async function forgetOwn(): Promise<void> { await deleteOwn(); own = undefined; openDemo(); }
export const hasOwn = (): boolean => !!own || !!ownId();

let counter = 0;
export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/** Adds a sighting to the log. The log only grows: a correction is a new entry. */
export function addSighting(s: Omit<Sighting, 'id'>): Sighting {
  const full: Sighting = { ...s, id: newId('s') };
  app.book.sightings.push(full);
  saveOwn(); changed();
  return full;
}

export function removeSighting(id: string): void {
  app.book.sightings = app.book.sightings.filter(s => s.id !== id);
  saveOwn(); changed();
}

export const eye = (p: Person): Vec3 => [p.at[0], 1.55, p.at[1]];
