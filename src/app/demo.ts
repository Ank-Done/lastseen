// The demo house, made by code: a family flat with a patio somewhere in Mexico. The people are invented.
// Everything here is demo data and every screen that shows it says so.
import type { Anchor, How, Member, Quat, Room, Sighting, Thing, Vec3 } from '../model';
import { getLang } from './i18n';
import type { Lang, Two } from './i18n';
import type { Book, Door, Furniture, HouseCamera } from './world';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const yaw = (deg: number): Quat => { const a = (deg * Math.PI) / 360; return [0, Math.sin(a), 0, Math.cos(a)]; };

export const DEMO_ID = 'demo-casa-quintanar';

const everyone = ['marisol', 'iker', 'chema'];
const withGuest = [...everyone, 'lupe'];

// Ids are plain numbers (r1, t1, f1): they show up in tool calls and results, where a Spanish or an English word
// would look like a name left untranslated.
const rooms: (Room & { names: Two })[] = [
  { id: 'r1', name: 'Sala y comedor', names: { en: 'Living room', es: 'Sala y comedor' }, floor: [[0, 0], [5, 0], [5, 4.5], [0, 4.5]], level: 0, height: 2.5, onlyFor: withGuest },
  { id: 'r2', name: 'Cocina', names: { en: 'Kitchen', es: 'Cocina' }, floor: [[5, 0], [8, 0], [8, 3], [5, 3]], level: 0, height: 2.5, onlyFor: withGuest },
  { id: 'r3', name: 'Patio', names: { en: 'Patio', es: 'Patio' }, floor: [[5, 3], [8, 3], [8, 5.6], [5, 5.6]], level: 0, height: 2.5 },
  { id: 'r4', name: 'Pasillo', names: { en: 'Hallway', es: 'Pasillo' }, floor: [[0, 4.5], [5, 4.5], [5, 5.6], [0, 5.6]], level: 0, height: 2.5 },
  { id: 'r5', name: 'Recámara de Marisol', names: { en: 'Marisol’s bedroom', es: 'Recámara de Marisol' }, floor: [[0, 5.6], [3, 5.6], [3, 9], [0, 9]], level: 0, height: 2.5, onlyFor: ['marisol'] },
  { id: 'r6', name: 'Cuarto de Iker', names: { en: 'Iker’s room', es: 'Cuarto de Iker' }, floor: [[3, 5.6], [5.8, 5.6], [5.8, 9], [3, 9]], level: 0, height: 2.5 },
  { id: 'r7', name: 'Baño', names: { en: 'Bathroom', es: 'Baño' }, floor: [[5.8, 5.6], [8, 5.6], [8, 9], [5.8, 9]], level: 0, height: 2.5, onlyFor: withGuest },
];

const doors: Door[] = [
  { at: [1, 0], width: 0.95 }, { at: [5, 1.5], width: 0.9 }, { at: [6.5, 3], width: 0.9 }, { at: [2.5, 4.5], width: 1.7 },
  { at: [5, 5.05], width: 0.8 }, { at: [1.5, 5.6], width: 0.85 }, { at: [4.2, 5.6], width: 0.85 }, { at: [7, 5.6], width: 0.8 },
];

const f = (id: string, roomId: string, en: string, es: string, min: Vec3, max: Vec3, colour: string, shape?: Furniture['shape']): Furniture =>
  ({ id, roomId, name: { en, es }, min, max, colour, shape });

const wood = '#b98a5a', pale = '#e9e4d8', dark = '#5b4a3f';
const furniture: Furniture[] = [
  f('f1', 'r1', 'console by the door', 'mueble de la entrada', [1.9, 0, 0.05], [2.9, 0.85, 0.42], wood, 'console'),
  f('f2', 'r1', 'bookshelf', 'librero', [0.05, 0, 0.3], [0.38, 1.8, 1.4], wood, 'shelf'),
  f('f3', 'r1', 'sofa', 'sofá', [0.1, 0, 1.7], [1.0, 0.45, 3.7], '#2f5d8a', 'sofa'),
  f('f4', 'r1', 'coffee table', 'mesa de centro', [1.6, 0, 2.3], [2.4, 0.4, 3.1], wood, 'table'),
  f('f5', 'r1', 'TV stand', 'mueble de la tele', [4.55, 0, 2.3], [4.95, 0.5, 3.9], dark, 'tv'),
  f('f6', 'r1', 'dining table', 'mesa del comedor', [3.2, 0, 0.5], [4.4, 0.75, 1.5], wood, 'table'),
  f('f7', 'r2', 'kitchen counter', 'barra de la cocina', [5.1, 0, 0.05], [7.9, 0.9, 0.65], pale, 'counter'),
  f('f8', 'r2', 'kitchen table', 'mesa de la cocina', [5.9, 0, 1.5], [6.9, 0.75, 2.2], wood, 'table'),
  f('f9', 'r2', 'fridge', 'refri', [7.3, 0, 2.2], [7.95, 1.75, 2.9], '#dfe4e6', 'fridge'),
  f('f10', 'r3', 'washing sink', 'lavadero', [7.2, 0, 3.2], [7.95, 0.85, 4.2], '#b9b3a7', 'sink'),
  f('f11', 'r3', 'bench', 'banca', [5.9, 0, 5.1], [7.0, 0.45, 5.5], wood, 'bench'),
  f('f12', 'r3', 'plant pot', 'maceta', [5.2, 0, 3.2], [5.64, 0.4, 3.64], '#b5532d', 'plant'),
  f('f13', 'r3', 'plant pot', 'maceta', [5.2, 0, 4.2], [5.64, 0.4, 4.64], '#b5532d', 'plant'),
  f('f14', 'r3', 'plant pot', 'maceta', [7.4, 0, 4.9], [7.84, 0.4, 5.34], '#b5532d', 'plant'),
  f('f15', 'r4', 'shoe rack', 'zapatera', [0.1, 0, 5.2], [1.0, 0.5, 5.55], wood, 'rack'),
  f('f16', 'r5', 'bed', 'cama', [0.2, 0, 6.9], [1.8, 0.5, 8.9], '#d9c9d6', 'bed'),
  f('f17', 'r5', 'night table', 'buró', [1.9, 0, 8.4], [2.4, 0.55, 8.9], wood, 'drawers'),
  f('f18', 'r5', 'dresser', 'tocador', [2.5, 0, 5.9], [2.95, 0.8, 7.1], wood, 'drawers'),
  f('f19', 'r6', 'bed', 'cama', [4.6, 0, 7.0], [5.7, 0.5, 8.9], '#9fc2b3', 'bed'),
  f('f20', 'r6', 'desk', 'escritorio', [3.1, 0, 6.2], [3.7, 0.75, 7.6], wood, 'table'),
  f('f21', 'r7', 'washbasin', 'lavabo', [5.9, 0, 8.5], [6.5, 0.85, 8.95], '#eef1f1', 'basin'),
  f('f22', 'r7', 'toilet', 'excusado', [7.3, 0, 5.8], [7.8, 0.42, 6.4], '#eef1f1', 'toilet'),
];

const a = (id: string, name: string, pos: Vec3, deg: number): Anchor => ({ id, name, size: 0.16, pose: { pos, rot: yaw(deg) }, error: 0.02 });
const anchors: Anchor[] = [
  a('a1', 'Puerta de entrada / Front door', [1.7, 1.4, 0.01], 0), a('a2', 'Sala, pared del sofá / Living room, sofa wall', [0.01, 1.4, 2.7], 90),
  a('a3', 'Cocina, sobre la barra / Kitchen, above the counter', [6.5, 1.4, 0.01], 0), a('a4', 'Patio, lavadero / Patio, washing sink', [7.99, 1.4, 3.7], -90),
  a('a5', 'Pasillo / Hallway', [2.6, 1.4, 5.59], 180), a('a6', 'Recámara de Marisol / Marisol’s bedroom', [0.01, 1.4, 7.6], 90),
  a('a7', 'Cuarto de Iker / Iker’s room', [4.4, 1.4, 8.99], 180), a('a8', 'Baño / Bathroom', [7.99, 1.4, 7.4], -90),
];

const members: Member[] = [
  { id: 'marisol', name: 'Marisol', colour: '#c2187a', rights: 'owner' },
  { id: 'iker', name: 'Iker', colour: '#1f6fb5', rights: 'member' },
  { id: 'chema', name: 'Abuelo Chema', colour: '#2d7d5a', rights: 'member' },
  { id: 'lupe', name: 'Tía Lupe', colour: '#8a6d1c', rights: 'guest', until: 0 /* set below */ },
];

const cameras: HouseCamera[] = [{ id: 'cam1', name: { en: 'Hallway camera', es: 'Cámara del pasillo' }, roomId: 'r4', at: [4.9, 2.2, 4.6] }];

/** `also`: what else people call it, in each language. A thing answers to all of them whatever the page's language is. */
const th = (id: string, en: string, es: string, also: { en: string[]; es: string[] }, ownerId: string | undefined, colour: string, labelled = true): Thing & { names: Two; also: { en: string[]; es: string[] } } =>
  ({ id, name: es, names: { en, es }, also, otherNames: also.es, ownerId, colour, labelSize: labelled ? 0.025 : undefined });

const things = [
  th('t1', 'keys', 'llaves', { en: ['keys', 'house keys', 'key'], es: ['llaves de la casa', 'llavero'] }, 'marisol', '#d9a514'),
  th('t2', 'wallet', 'cartera', { en: ['wallet', 'purse'], es: ['billetera'] }, 'marisol', '#7a3b1e'),
  th('t3', 'Iker’s phone', 'celular de Iker', { en: ['phone', 'iker phone'], es: ['cel', 'celular', 'teléfono', 'telefono'] }, 'iker', '#1c2233'),
  th('t4', 'grandpa’s glasses', 'lentes del abuelo', { en: ['glasses'], es: ['lentes', 'anteojos', 'gafas'] }, 'chema', '#454d57'),
  th('t5', 'TV remote', 'control de la tele', { en: ['remote', 'tv remote'], es: ['control', 'control remoto'] }, undefined, '#2b2b2f', false),
  th('t6', 'charger', 'cargador', { en: ['charger', 'phone charger'], es: ['cargador del cel'] }, 'iker', '#f1f1ee'),
  th('t7', 'scissors', 'tijeras', { en: ['scissors', 'kitchen scissors'], es: ['tijeras de la cocina'] }, undefined, '#d23b2f'),
  th('t8', 'Iker’s backpack', 'mochila de Iker', { en: ['backpack', 'school bag'], es: ['mochila'] }, 'iker', '#28457a', false),
  th('t9', 'umbrella', 'paraguas', { en: ['umbrella'], es: ['sombrilla'] }, undefined, '#3a3f8f'),
  th('t10', 'blue lunch box', 'tupper azul', { en: ['lunch box', 'container'], es: ['tupper', 'topper'] }, 'marisol', '#2a78c9'),
  th('t11', 'Marisol’s passport', 'pasaporte de Marisol', { en: ['passport'], es: ['pasaporte'] }, 'marisol', '#1d5c46'),
];

/** Builds the demo with times that end shortly before `now`, so "40 minutes ago" is always true. */
export function makeDemo(now: number = Date.now(), lang: Lang = getLang()): Book {
  // Notes are written in both languages, "es / en": only the visitor's half is kept.
  const said = (note: string | undefined): string | undefined => { if (!note) return note; const [es, en] = note.split(' / '); return (lang === 'es' ? es : en ?? es)?.trim(); };
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  // Only whole days back, so every time lies in the past whatever the hour is now.
  const day = (daysAgo: number, h: number, m: number): number => midnight.getTime() - Math.max(1, daysAgo) * DAY + h * HOUR + m * MIN;
  let n = 0;
  const see = (thingId: string, at: number, by: string, what: Sighting['what'], place?: [Vec3, number, How, string], note?: string, camera = false): Sighting => {
    const id = `s${++n}`;
    return {
      id, thingId, at, by: { kind: camera ? 'camera' : 'member', id: by }, what, note: said(note),
      place: place && { at: place[0], doubt: place[1], how: place[2], roomId: place[3] },
      picture: place && place[2] !== 'by-hand' ? `demo:${id}` : undefined,
    };
  };
  const sightings: Sighting[] = [
    // The little mystery: everybody says Iker lost the scissors. The trail knows better.
    see('t7', day(6, 8, 20), 'marisol', 'left', [[5.6, 0.93, 0.35], 0.1, 'label-and-anchor', 'r2']),
    see('t7', day(4, 16, 10), 'iker', 'took', undefined, 'Para la maqueta de la escuela / For the school model'),
    see('t7', day(4, 19, 30), 'iker', 'left', [[3.35, 0.78, 6.5], 0.12, 'label-and-anchor', 'r6']),
    see('t7', day(2, 9, 15), 'chema', 'took', undefined, 'Para podar las plantas / To prune the plants'),
    see('t7', day(2, 10, 5), 'chema', 'left', [[7.55, 0.88, 3.7], 0.12, 'label-and-anchor', 'r3']),

    see('t1', day(3, 20, 40), 'marisol', 'left', [[2.4, 0.9, 0.22], 0.1, 'label-and-anchor', 'r1']),
    see('t1', day(1, 7, 55), 'marisol', 'took'),
    see('t1', day(1, 21, 10), 'marisol', 'left', [[6.3, 0.78, 1.8], 0.14, 'label-and-anchor', 'r2']),
    see('t1', now - 40 * MIN, 'iker', 'seen', [[2.42, 0.9, 0.24], 0.12, 'label-and-anchor', 'r1']),

    see('t2', day(2, 22, 0), 'marisol', 'left', [[2.3, 0.9, 0.2], 0.12, 'label-and-anchor', 'r1']),
    see('t2', day(1, 22, 5), 'marisol', 'left', [[2.72, 0.83, 6.4], 0.15, 'label-and-anchor', 'r5']),

    see('t3', day(1, 15, 0), 'iker', 'left', [[3.4, 0.78, 7.2], 0.15, 'label-and-anchor', 'r6']),
    see('t3', now - 2 * HOUR, 'chema', 'seen', [[0.55, 0.5, 2.9], 0.3, 'marked-in-photo', 'r1']),

    see('t4', day(1, 18, 30), 'chema', 'left', [[6.4, 0.5, 5.3], 0.2, 'label-and-match', 'r3']),
    see('t4', now - 5 * HOUR, 'marisol', 'seen', [[6.4, 0.78, 1.85], 0.1, 'label-and-anchor', 'r2']),

    see('t5', day(3, 21, 15), 'iker', 'seen', [[4.7, 0.52, 3.1], 1.2, 'by-hand', 'r1'], 'Por la tele / Somewhere by the TV'),

    see('t6', day(1, 17, 45), 'iker', 'left', [[3.4, 0.78, 6.9], 0.25, 'label-and-match', 'r6']),

    see('t8', day(1, 14, 35), 'cam1', 'seen', [[0.6, 0.3, 5.0], 0.45, 'camera', 'r4'], undefined, true),
    see('t8', now - 3 * HOUR, 'cam1', 'seen', [[0.55, 0.55, 5.37], 0.4, 'camera', 'r4'], undefined, true),

    see('t9', day(5, 9, 0), 'marisol', 'left', [[0.5, 0.2, 5.3], 0.3, 'marked-in-photo', 'r4']),
    see('t9', day(1, 16, 20), 'chema', 'took', undefined, 'Me lo llevo, va a llover / Taking it, rain is coming'),

    see('t10', day(2, 13, 10), 'marisol', 'left', [[7.0, 0.93, 0.35], 0.1, 'label-and-anchor', 'r2']),
  ].sort((x, y) => x.at - y.at);

  const roomNames: Record<string, Two> = {}; for (const r of rooms) roomNames[r.id] = r.names;
  const thingNames: Record<string, Two> = {}; for (const t of things) thingNames[t.id] = t.names;
  const aliases: Record<string, string[]> = {}; for (const t of things) aliases[t.id] = t.also[lang === 'es' ? 'en' : 'es'];
  return {
    house: { id: DEMO_ID, name: 'Casa Quintanar', demo: true, rooms: rooms.map(({ names, ...r }) => ({ ...r, name: names[lang] })), anchors: anchors.map(x => ({ ...x, name: said(x.name) ?? x.name })), scan: { keyframes: [] } },
    roomNames, thingNames, aliases, furniture, doors, cameras,
    members: members.map(m => (m.id === 'lupe' ? { ...m, until: now + 2 * DAY } : m)),
    things: things.map(({ names, also, ...t }) => ({ ...t, name: names[lang], otherNames: also[lang] })), sightings, meId: 'marisol',
  };
}

/** Three questions a stranger can ask in the first minute. */
export const demoQuestions = (): { en: string; es: string }[] => [
  { en: 'Where are the keys?', es: '¿Dónde están las llaves?' },
  { en: 'Who had the scissors last?', es: '¿Quién tuvo las tijeras al último?' },
  { en: 'Where is the TV remote?', es: '¿Dónde está el control de la tele?' },
  { en: 'Where is the umbrella?', es: '¿Dónde está el paraguas?' },
];
