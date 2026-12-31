// Seen it: the shortest way in the app. Open, one picture of what you put down, done.
import type { Place, Sighting, Thing } from '../../model';
import { maySeeSighting } from '../answer';
import { announce, fill, h } from '../dom';
import { ago, metres, tr } from '../i18n';
import { plan } from '../map2d';
import { knownCodes, lensOf, loadSee, pictureFromFile } from '../ports';
import { byName, cap, placeLine, thingName } from '../say';
import type { Ctx, Screen } from '../shell';
import { addSighting, app, me, removeSighting } from '../state';
import { roomAt } from '../words';

export function seenScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'screen screen-seen' });
  const book = app.book;

  const startView = (msg?: string): void => {
    const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'sr-only', id: 'seen-file', onchange: () => { const f = file.files?.[0]; if (f) void read(f); } });
    fill(el,
      h('h1', null, tr('Seen it', 'Lo vi')),
      h('p', { class: 'lede' }, tr('Take one picture of what you just put down: wallet, phone, keys. Labels in the picture are read by themselves, and a wall mark in the same picture gives the exact place.', 'Toma una foto de lo que acabas de dejar: cartera, celular, llaves. Las etiquetas de la foto se leen solas, y una marca de pared en la misma foto da el lugar exacto.')),
      msg ? h('p', { class: 'notice', role: 'status' }, msg) : null,
      file,
      h('label', { class: 'shutter', for: 'seen-file', tabIndex: 0, role: 'button', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } } },
        h('span', { class: 'shutter-ring', 'aria-hidden': 'true' }), tr('Take the picture', 'Tomar la foto')),
      app.demo ? h('button', { class: 'btn', type: 'button', onclick: demoPicture }, tr('No camera here: use a demo picture', 'Sin cámara aquí: usar una foto de demostración')) : null,
      book.things.length ? h('button', { class: 'link', type: 'button', onclick: () => choose(undefined) }, tr('Report without a picture', 'Avisar sin foto')) : null,
      book.things.length === 0 ? h('p', { class: 'empty' }, tr('Register a thing first, in My house.', 'Primero registra una cosa, en Mi casa.')) : null,
      recent(),
    );
  };

  /** The latest reports of the house, newest first: what a new picture will be added to. A row shows its place in the model. */
  function recent(): HTMLElement | null {
    const mine = me();
    // One row for each thing: its newest report that this person may see.
    const had = new Set<string>();
    const rows = book.sightings.filter(s => maySeeSighting(book, s, mine)).sort((a, b) => b.at - a.at).filter(s => !had.has(s.thingId) && !!had.add(s.thingId)).slice(0, 5);
    if (rows.length === 0) return null;
    return h('section', { class: 'recent' }, h('h2', null, tr('Latest reports', 'Últimos avisos')),
      h('ul', { class: 'recent-list' }, rows.map(s => {
        const thing = book.things.find(t => t.id === s.thingId); if (!thing) return null;
        const est = !s.place || s.place.doubt > 0.35;
        const words = [h('strong', null, cap(thingName(book, thing))), ' ', s.place ? placeLine(book, s.place) : tr('taken along, no place', 'se lo llevaron, sin lugar'),
          h('span', { class: 'recent-by' }, ' ', byName(book, s), ', ', ago(Date.now() - s.at))];
        const mark = h('span', { class: `state-mark ${s.place ? (est ? 'is-est' : 'is-sure') : 'is-none'}`, 'aria-hidden': 'true' });
        return h('li', null, s.place
          ? h('button', { class: 'recent-row', type: 'button', onclick: () => { ctx.view.setFocus({ thing, answer: { state: 'unknown', reason: 'never-seen' }, sighting: s }); } }, mark, h('span', null, words))
          : h('div', { class: 'recent-row' }, mark, h('span', null, words)));
      })));
  }

  async function read(f: File): Promise<void> {
    el.replaceChildren(h('p', { class: 'busy', role: 'status' }, tr('Reading the labels in your picture…', 'Leyendo las etiquetas de tu foto…')));
    try {
      const { picture, url, bytes } = await pictureFromFile(f);
      const see = await loadSee();
      const saved: Sighting[] = [];
      if (see) {
        const hits = see.readCodes(picture, { known: knownCodes(book.house, book.things) });
        const lens = lensOf(see, picture.width, picture.height, bytes);
        const sizes: Record<string, number> = {}; for (const t of book.things) if (t.labelSize) sizes[t.id] = t.labelSize;
        const placed = hits.some(x => x.kind === 'thing') ? see.placeThing({ lens, hits }, book.house, { labelSizes: sizes }) : undefined;
        if (placed?.ok) for (const p of placed.places) {
          if (!p.thingId || !book.things.some(t => t.id === p.thingId)) continue;
          saved.push(addSighting({ thingId: p.thingId, at: Date.now(), by: { kind: 'member', id: me().id }, what: 'seen', place: p.place, picture: url }));
        }
      }
      if (saved.length) done(saved); else choose(url, see ? tr('No label could be placed from this picture. Say what is in it and tap where it is.', 'No se pudo ubicar ninguna etiqueta en esta foto. Di qué hay en ella y toca dónde está.') : tr('This copy of the app cannot read labels. Say what is in the picture and tap where it is.', 'Esta copia de la app no puede leer etiquetas. Di qué hay en la foto y toca dónde está.'));
    } catch {
      startView(tr('That file could not be read as a picture. Try again.', 'Ese archivo no se pudo leer como foto. Intenta de nuevo.'));
    }
  }

  function demoPicture(): void {
    const spots: [string, [number, number, number]][] = [['t1', [2.25, 0.9, 0.22]], ['t2', [2.5, 0.9, 0.2]], ['t3', [2.72, 0.9, 0.25]]];
    const saved: Sighting[] = [];
    for (const [id, at] of spots) {
      const s = addSighting({ thingId: id, at: Date.now(), by: { kind: 'member', id: me().id }, what: 'seen', place: { at, doubt: 0.12, how: 'label-and-anchor', roomId: 'r1' } });
      s.picture = `demo:${s.id}`; saved.push(s);
    }
    done(saved, true);
  }

  function done(saved: Sighting[], demo = false): void {
    const first = saved[0] as Sighting;
    app.focus = undefined; ctx.view.setFocus({ thing: book.things.find(t => t.id === first.thingId) as Thing, answer: { state: 'unknown', reason: 'never-seen' }, sighting: first });
    const names = saved.map(s => thingName(book, book.things.find(t => t.id === s.thingId) as Thing));
    const where = first.place ? placeLine(book, first.place) : '';
    const sure = first.place ? tr(`Measured to within ${metres(first.place.doubt)}.`, `Medido con ${metres(first.place.doubt)} de margen.`) : '';
    announce(tr(`Saved: ${names.join(', ')}. ${where}`, `Guardado: ${names.join(', ')}. ${where}`));
    fill(el,
      h('h1', null, tr('Saved', 'Guardado')),
      h('ul', { class: 'saved-list' }, names.map(n => h('li', null, n))),
      h('p', { class: 'lede' }, where, ' ', first.place && first.place.how !== 'by-hand' ? sure : first.place ? tr(`By hand, so only to about ${metres(first.place.doubt)}.`, `A mano, así que con unos ${metres(first.place.doubt)} de margen.`) : ''),
      demo ? h('p', { class: 'notice' }, tr('Demo: on a phone the labels are read from your own picture.', 'Demostración: en un celular las etiquetas se leen de tu propia foto.')) : null,
      h('div', { class: 'slip-actions' },
        h('button', { class: 'btn btn-main', type: 'button', onclick: () => ctx.go('') }, tr('Done', 'Listo')),
        h('button', { class: 'btn', type: 'button', onclick: () => { for (const s of saved) removeSighting(s.id); ctx.view.setFocus(undefined); startView(tr('Taken back. Nothing was saved.', 'Deshecho. No se guardó nada.')); } }, tr('Undo', 'Deshacer'))),
    );
  }

  /** Without a readable label: pick the things, tap the plan. Honest about being less exact. */
  function choose(url: string | undefined, msg?: string): void {
    const picked = new Set<string>(); let place: Place | undefined; let what: Sighting['what'] = 'seen';
    const planBox = h('div', { class: 'plan-box' });
    const save = h('button', { class: 'btn btn-main', type: 'button', disabled: true, onclick: () => {
      const saved = [...picked].map(id => addSighting({ thingId: id, at: Date.now(), by: { kind: 'member', id: me().id }, what, place: what === 'took' ? undefined : place, picture: url }));
      done(saved);
    } }, tr('Save', 'Guardar'));
    const check = (): void => { save.disabled = picked.size === 0 || (what !== 'took' && !place); };
    const draw = (): void => {
      planBox.replaceChildren(plan(book, { askerId: me().id, place, onTap: (x, z) => {
        const room = roomAt(book.house.rooms, x, z);
        place = { at: [x, 0.8, z], doubt: 1, how: 'by-hand', roomId: room?.id }; draw(); check();
      } }));
    };
    draw();
    fill(el,
      h('h1', null, tr('What did you see, and where?', '¿Qué viste y dónde?')),
      msg ? h('p', { class: 'notice', role: 'status' }, msg) : null,
      url ? h('img', { class: 'seen-thumb', src: url, alt: tr('Your picture', 'Tu foto') }) : null,
      h('div', { class: 'chips', role: 'group', 'aria-label': tr('Things', 'Cosas') }, book.things.filter(t => !t.retired).map(t => {
        const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: () => { if (picked.has(t.id)) picked.delete(t.id); else picked.add(t.id); b.setAttribute('aria-pressed', String(picked.has(t.id))); check(); } }, thingName(book, t));
        return b;
      })),
      h('fieldset', { class: 'what' }, h('legend', null, tr('What happened', 'Qué pasó')),
        ([['seen', tr('I saw it there', 'Lo vi ahí')], ['left', tr('I left it there', 'Lo dejé ahí')], ['took', tr('I have it with me now', 'Lo traigo conmigo')]] as const).map(([v, label]) =>
          h('label', null, h('input', { type: 'radio', name: 'what', value: v, checked: v === what, onchange: () => { what = v; planBox.hidden = v === 'took'; check(); } }), ' ', label))),
      h('p', { class: 'hint' }, book.house.rooms.length ? tr('Tap the plan where it is. A place given by hand counts as estimated, about 1 m.', 'Toca el plano donde está. Un lugar dado a mano cuenta como estimado, más o menos 1 m.') : tr('This house has no rooms yet, so only “I have it with me” can be saved.', 'Esta casa aún no tiene cuartos; solo se puede guardar “Lo traigo conmigo”.')),
      planBox,
      h('div', { class: 'slip-actions' }, save, h('button', { class: 'btn', type: 'button', onclick: () => startView() }, tr('Cancel', 'Cancelar'))),
    );
  }

  startView();
  return { el, stage: !ctx.phone };
}
