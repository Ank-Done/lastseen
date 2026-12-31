// The sentences and the answer slip that several screens share. Nothing here says more than was measured.
import type { Answer, How, Place, Sighting, Thing } from '../model';
import { trail, whoHadItLast } from './answer';
import { h } from './dom';
import { ago, clock, metres, tr, two } from './i18n';
import { noteWords, ownOpen, pictureUrl } from './own';
import { pagePicture, reliefControl, storedPicture } from './relief';
import { app } from './state';
import type { HouseView, Spot } from './view3d';
import { placeWords } from './words';
import type { Book } from './world';

export const thingName = (book: Book, t: Thing): string => (book.thingNames[t.id] ? two(book.thingNames[t.id]!) : t.name);

export function byName(book: Book, s: Sighting): string {
  if (s.by.kind === 'camera') { const c = book.cameras.find(x => x.id === s.by.id); return c ? two(c.name) : tr('a house camera', 'una cámara de la casa'); }
  return book.members.find(m => m.id === s.by.id)?.name ?? tr('somebody who left the circle', 'alguien que ya no está en el círculo');
}

/**
 * Where the centimetres come from. The one place that says it: it changes when the test with a real phone is done
 * (docs/real-photo-test.md).
 */
export const MEASURED_SO_FAR = (): string => tr('The centimetres come from tests with pictures drawn by a computer; with a real phone they may be worse.', 'Los centímetros vienen de pruebas con imágenes dibujadas por computadora; con un celular real pueden ser peores.');

export function howWords(how: How): string {
  switch (how) {
    case 'label-and-anchor': return tr('its label and a wall mark in one picture', 'su etiqueta y una marca de pared en la misma foto');
    case 'label-and-match': return tr('its label, and the picture compared with the scan', 'su etiqueta, y la foto comparada con el escaneo');
    case 'marked-in-photo': return tr('pointed at by hand in a photo', 'señalado a mano en una foto');
    case 'camera': return tr('seen by a house camera', 'visto por una cámara de la casa');
    case 'by-hand': return tr('pointed at on the plan, without a picture', 'señalado en el plano, sin foto');
  }
}

export function whatWords(s: Sighting): string {
  return s.what === 'took' ? tr('took it', 'lo tomó') : s.what === 'left' ? tr('left it there', 'lo dejó ahí') : tr('saw it there', 'lo vio ahí');
}

export function stateLabel(a: Answer): string {
  switch (a.state) {
    case 'measured': return tr('Measured', 'Medido');
    case 'estimated': return tr('Estimated', 'Estimado');
    case 'with-somebody': return tr('With somebody', 'Lo trae alguien');
    case 'unknown': return tr('Not known', 'No se sabe');
    case 'ask-which': return tr('Which one?', '¿Cuál?');
  }
}

const OLD_MS = 36 * 3600_000;

/** The answer as one or two plain sentences, for the slip, the chat and screen readers. */
export function answerSentence(book: Book, a: Answer): string {
  switch (a.state) {
    case 'measured': case 'estimated': {
      const who = byName(book, a.last); const where = placeWords(book, a.last.place.at, a.room);
      const seen = tr(`${cap(who)} ${whatWords(a.last)} ${ago(a.ageMs)}.`, `${cap(who)} ${whatWords(a.last)} ${ago(a.ageMs)}.`);
      const sure = a.state === 'measured'
        ? tr(`Measured to within ${metres(a.last.place.doubt)}.`, `Medido con ${metres(a.last.place.doubt)} de margen.`)
        : tr(`Only estimated: look within ${metres(a.last.place.doubt)} of the spot.`, `Solo estimado: busca a ${metres(a.last.place.doubt)} a la redonda.`);
      const old = a.ageMs > OLD_MS ? ' ' + tr('That is old; it may have moved since.', 'Eso ya tiene tiempo; pudo haberse movido.') : '';
      return `${where} ${seen} ${sure}${old}`;
    }
    case 'with-somebody': {
      const who = byName(book, a.last);
      return tr(`${cap(who)} reported taking it ${ago(a.ageMs)}. No place has been reported since.`, `${cap(who)} avisó que lo tomó ${ago(a.ageMs)}. Desde entonces nadie ha reportado un lugar.`);
    }
    case 'unknown':
      return a.reason === 'no-such-thing'
        ? tr('No thing with that name is registered in this house.', 'No hay ninguna cosa registrada con ese nombre en esta casa.')
        : tr('There is no sighting of it that you may see. Nobody has reported it yet, or it is not yours to see.', 'No hay ningún avistamiento que puedas ver. Nadie lo ha reportado todavía, o no te corresponde verlo.');
    case 'ask-which':
      return tr(`Several things answer to that: ${a.candidates.map(c => thingName(book, c)).join(', ')}.`, `Varias cosas responden a eso: ${a.candidates.map(c => thingName(book, c)).join(', ')}.`);
  }
}

export function lastHadSentence(book: Book, thing: Thing, askerId: string): string {
  const s = whoHadItLast(book, thing.id, askerId);
  if (!s) return tr('Nobody has reported taking or placing it.', 'Nadie ha reportado haberlo tomado o dejado.');
  const note = s.note ? ` “${noteIn(s.note)}”` : '';
  const what = s.what === 'took' ? tr('reported taking it', 'avisó que lo tomó') : tr('reported leaving it where it is', 'avisó que lo dejó donde está');
  return tr(`${cap(byName(book, s))} ${what}, ${clock(s.at)}.${note} That is the record, not a verdict.`, `${cap(byName(book, s))} ${what}, ${clock(s.at)}.${note} Es el registro, no un veredicto.`);
}

/** Demo notes are written "español / English". */
export const noteIn = (note: string): string => { const p = note.split(' / '); return p.length === 2 ? tr(p[1]!, p[0]!) : note; };

export const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

// ---------- pictures ----------

const drawn = new Map<string, { url: string; spot?: Spot; w: number; h: number }>();
export const forgetPictures = (): void => drawn.clear();

/** The picture of a sighting. Demo pictures are drawn from the model when first asked for. */
export function pictureOf(view: HouseView, s: Sighting): { url: string; spot?: Spot; w: number; h: number } | undefined {
  if (!s.picture) return undefined;
  const hit = drawn.get(s.id); if (hit) return hit;
  let made: { url: string; spot?: Spot; w: number; h: number } | undefined;
  if (s.picture.startsWith('demo:') && s.place) { const p = view.renderPicture(s.place); made = { ...p, w: 640, h: 480 }; }
  else if (s.picture.startsWith('data:') || s.picture.startsWith('blob:')) made = { url: s.picture, w: 4, h: 3 };
  if (made) drawn.set(s.id, made);
  return made;
}

export function evidence(view: HouseView, book: Book, s: Sighting): HTMLElement | undefined {
  const p = pictureOf(view, s);
  if (!p && s.picture && ownOpen()) {
    // A picture kept in this device's database: it is fetched when shown.
    const img = h('img', { alt: tr(`Picture by ${byName(book, s)}, ${clock(s.at)}`, `Foto de ${byName(book, s)}, ${clock(s.at)}`) });
    const fig = h('figure', { class: 'evidence', hidden: true }, h('div', { class: 'evidence-frame' }, img), h('figcaption', null, `${byName(book, s)}, ${clock(s.at)}`));
    void pictureUrl(s.picture).then(url => { if (url) { img.src = url; fig.hidden = false; } });
    fig.append(reliefControl(view, book, storedPicture(s.picture)));
    return fig;
  }
  if (!p) return undefined;
  const fig = h('figure', { class: 'evidence' });
  const frame = h('div', { class: 'evidence-frame' }, h('img', { src: p.url, alt: tr(`Picture by ${byName(book, s)}, ${clock(s.at)}`, `Foto de ${byName(book, s)}, ${clock(s.at)}`), loading: 'lazy' }));
  if (p.spot?.visible && s.place) {
    const est = s.place.doubt > 0.35;
    frame.append(h('span', {
      class: `evidence-ring ${est ? 'is-estimated' : 'is-measured'}`,
      style: { left: `${(p.spot.x / p.w) * 100}%`, top: `${(p.spot.y / p.h) * 100}%`, width: `${Math.max(7, (p.spot.r * 2 / p.w) * 100)}%` },
    }));
  }
  fig.append(frame, h('figcaption', null,
    s.picture?.startsWith('demo:') ? tr('Demo picture, drawn by the computer. ', 'Foto de demostración, dibujada por la computadora. ') : '',
    tr(`${byName(book, s)}, ${clock(s.at)}`, `${byName(book, s)}, ${clock(s.at)}`)));
  // A photo taken in this visit of the own house, not yet read back from the database.
  if (ownOpen() && s.picture && !s.picture.startsWith('demo:')) fig.append(reliefControl(view, book, pagePicture(s.id, p.url)));
  return fig;
}

// ---------- the slip ----------

export interface SlipActions { guide?: (t: Thing) => void; trail?: (t: Thing) => void; pick?: (t: Thing) => void }

/** The answer on paper: state, place in words, who and when, how sure, and the evidence. */
export function slip(view: HouseView, a: Answer, askerId: string, opts: { who?: boolean } & SlipActions = {}): HTMLElement {
  const book = app.book;
  const el = h('article', { class: `slip is-${a.state}` });
  const thing = a.state === 'measured' || a.state === 'estimated' || a.state === 'with-somebody' ? a.thing : undefined;
  el.append(h('p', { class: 'slip-state' }, h('span', { class: 'state-mark', 'aria-hidden': 'true' }), stateLabel(a)));
  if (thing) el.append(h('h2', { class: 'slip-thing' }, cap(thingName(book, thing))));
  el.append(h('p', { class: 'slip-words' }, answerSentence(book, a)));
  if (a.state === 'measured' || a.state === 'estimated') {
    el.append(h('p', { class: 'slip-how' }, tr('How it was measured: ', 'Cómo se midió: '), howWords(a.last.place.how), '.',
      a.last.place.how === 'by-hand' ? '' : ' ' + MEASURED_SO_FAR()));
    if (a.last.note) el.append(h('p', { class: 'slip-note' }, `“${noteIn(a.last.note)}”`));
    const ev = evidence(view, book, a.last); if (ev) el.append(ev);
  }
  for (const line of noteWords(a)) el.append(h('p', { class: 'slip-how' }, line));
  if (a.state === 'with-somebody' && a.last.note) el.append(h('p', { class: 'slip-note' }, `“${noteIn(a.last.note)}”`));
  if (thing && opts.who) el.append(h('p', { class: 'slip-who' }, h('strong', null, tr('Who had it last. ', 'Quién lo tuvo al último. ')), lastHadSentence(book, thing, askerId)));
  if (a.state === 'ask-which') {
    el.append(h('div', { class: 'chips' }, a.candidates.map(c => h('button', { class: 'chip', type: 'button', onclick: () => opts.pick?.(c) }, thingName(book, c)))));
  }
  if (thing) {
    const row = h('div', { class: 'slip-actions' });
    if ((a.state === 'measured' || a.state === 'estimated') && opts.guide) row.append(h('button', { class: 'btn btn-main', type: 'button', onclick: () => opts.guide?.(thing) }, tr('Guide me there', 'Llévame ahí')));
    if (opts.trail && trail(book, thing.id, askerId).length > 0) row.append(h('button', { class: 'btn', type: 'button', onclick: () => opts.trail?.(thing) }, tr('See its trail', 'Ver su rastro')));
    if (row.childElementCount) el.append(row);
  }
  return el;
}

export function placeLine(book: Book, place: Place): string {
  return placeWords(book, place.at, book.house.rooms.find(r => r.id === place.roomId));
}
