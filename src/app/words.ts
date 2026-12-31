// A place, said the way a person in the house would say it. Pure functions.
import { floorOf } from '../see/place';
import type { Room, Vec3 } from '../model';
import { tr, two, metres } from './i18n';
import type { Book, Furniture } from './world';

export interface Person { at: [number, number]; /** Radians; 0 looks along +z, positive turns towards +x. */ heading: number }

export function inside(poly: [number, number][], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i] as [number, number]; const [xj, zj] = poly[j] as [number, number];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}
export const roomAt = (rooms: Room[], x: number, z: number): Room | undefined => rooms.find(r => inside(r.floor, x, z));

export function centre(room: Room): [number, number] {
  let x = 0, z = 0; for (const [px, pz] of room.floor) { x += px; z += pz; }
  return [x / room.floor.length, z / room.floor.length];
}

export const roomName = (book: Book, room: Room | undefined): string =>
  room ? (book.roomNames[room.id] ? two(book.roomNames[room.id]!) : room.name) : tr('somewhere in the house', 'en algún lugar de la casa');

export function furnitureAt(book: Book, at: Vec3): Furniture | undefined {
  const [x, y, z] = at; const pad = 0.12;
  return book.furniture.find(f => x >= f.min[0] - pad && x <= f.max[0] + pad && z >= f.min[2] - pad && z <= f.max[2] + pad && y <= f.max[1] + 0.35);
}

export function heightWords(y: number): string {
  if (y < 0.2) return tr('on the floor', 'en el piso');
  if (y < 0.62) return tr('at knee height', 'a la altura de la rodilla');
  if (y < 1.05) return tr('at hip height', 'a la altura de la cadera');
  if (y < 1.45) return tr('at chest height', 'a la altura del pecho');
  if (y < 1.8) return tr('at eye height', 'a la altura de los ojos');
  return tr('above your head', 'arriba de tu cabeza');
}

/** The room a point is in, also when one room lies above another: the highest floor that is not above the point. */
export function roomOf(rooms: Room[], at: Vec3): Room | undefined {
  let best: Room | undefined;
  for (const r of rooms) {
    if (!inside(r.floor, at[0], at[2]) || floorOf(r) > at[1] + 0.3) continue;
    if (!best || floorOf(r) > floorOf(best)) best = r;
  }
  return best ?? roomAt(rooms, at[0], at[2]);
}

/** Height above the floor of the room the point is in. `Room.level` is a storey number, not metres. */
export const aboveFloor = (book: Book, at: Vec3, room?: Room): number => { const r = room ?? roomOf(book.house.rooms, at); return at[1] - (r ? floorOf(r) : 0); };

/** "on the console by the door, at hip height" */
export function spotWords(book: Book, at: Vec3, room?: Room): string {
  const f = furnitureAt(book, at); const up = aboveFloor(book, at, room);
  if (!f) return heightWords(up);
  const top = at[1] >= f.max[1] - 0.1;
  const name = two(f.name);
  const on = top ? tr(`on the ${name}`, `sobre ${elLa(name)}`) : tr(`in the ${name}`, `en ${elLa(name)}`);
  return `${on}, ${heightWords(up)}`;
}

/** Spanish article for the furniture names of the demo; a guess by ending otherwise. */
function elLa(name: string): string {
  const first = name.split(' ')[0] ?? name;
  const fem = /a$|ión$|d$/.test(first) && !/sofá|buró/.test(first);
  return `${fem ? 'la' : 'el'} ${name}`.replace(/^el el |^la la /, m => m.slice(3));
}

const STEP = 0.7;
export function steps(m: number): string {
  const n = Math.max(1, Math.round(m / STEP));
  if (m < 0.6) return tr('within reach', 'al alcance de la mano');
  return n === 1 ? tr('one step', 'un paso') : tr(`${n} steps`, `${n} pasos`);
}

/** Angle from the person's nose to the target: 0 ahead, positive to the left, in radians (-π, π]. */
export function bearing(p: Person, at: Vec3): number {
  let b = Math.atan2(at[0] - p.at[0], at[2] - p.at[1]) - p.heading;
  while (b > Math.PI) b -= 2 * Math.PI; while (b <= -Math.PI) b += 2 * Math.PI;
  return b;
}

export function directionWords(b: number): string {
  const deg = (b * 180) / Math.PI; const abs = Math.abs(deg); const left = deg > 0;
  if (abs < 20) return tr('straight ahead', 'justo enfrente');
  if (abs < 60) return left ? tr('ahead, a little to the left', 'enfrente, un poco a la izquierda') : tr('ahead, a little to the right', 'enfrente, un poco a la derecha');
  if (abs < 120) return left ? tr('to your left', 'a tu izquierda') : tr('to your right', 'a tu derecha');
  if (abs < 160) return left ? tr('behind you, to the left', 'detrás de ti, a la izquierda') : tr('behind you, to the right', 'detrás de ti, a la derecha');
  return tr('behind you', 'detrás de ti');
}

/** "Behind you, three steps, on the shelf at hip height." */
export function guideWords(book: Book, p: Person, at: Vec3, doubt: number): string {
  const d = Math.hypot(at[0] - p.at[0], at[2] - p.at[1]);
  const here = roomAt(book.house.rooms, p.at[0], p.at[1]); const there = roomAt(book.house.rooms, at[0], at[2]);
  const parts: string[] = [];
  if (d <= Math.max(0.6, doubt)) parts.push(tr('You are there', 'Ya llegaste'));
  else { parts.push(cap(directionWords(bearing(p, at)))); parts.push(steps(d)); }
  if (there && here?.id !== there.id) parts.push(inRoom(book, there));
  parts.push(spotWords(book, at));
  let line = parts.join(', ') + '.';
  if (doubt > 0.35) line += ' ' + tr(`Look within ${metres(doubt)} of that spot.`, `Busca a ${metres(doubt)} a la redonda.`);
  return line;
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** "In the living room, on the console by the door, at hip height." */
export function placeWords(book: Book, at: Vec3, room: Room | undefined): string {
  const r = room ?? roomOf(book.house.rooms, at);
  return cap(`${inRoom(book, r)}, ${spotWords(book, at, r)}`) + '.';
}

/** "in the kitchen", "in Iker’s room", "en la cocina", "en el cuarto de Iker" */
export function inRoom(book: Book, room: Room | undefined): string {
  if (!room) return roomName(book, room);
  const name = roomName(book, room); const low = name.charAt(0).toLowerCase() + name.slice(1);
  return tr(/[’']s /.test(name) ? `in ${name}` : `in the ${low}`, `en ${elLa(low)}`);
}
