// Trail: every sighting of one thing, newest first, with who reported it and how it was measured.
import type { Sighting, Thing } from '../../model';
import { answerFor, trail } from '../answer';
import { fill, h, more } from '../dom';
import { ago, clock, metres, tr } from '../i18n';
import { byName, cap, evidence, howWords, lastHadSentence, noteIn, placeLine, thingName } from '../say';
import type { Ctx, Screen } from '../shell';
import { app, me } from '../state';

export function trailScreen(ctx: Ctx): Screen {
  const book = app.book; const asker = me();
  const el = h('div', { class: 'screen screen-trail' });
  const withTrail = book.things.filter(t => !t.retired && trail(book, t.id, asker.id).length > 0);
  let thing: Thing | undefined = app.focus?.thing && withTrail.includes(app.focus.thing) ? app.focus.thing : (app.demo ? withTrail.find(t => t.id === 't7') : undefined) ?? withTrail[0];

  const body = h('div');
  const draw = (): void => {
    if (!thing) { body.replaceChildren(h('p', { class: 'empty' }, tr('No sightings yet that you may see. The trail starts with the first Seen it.', 'Todavía no hay avistamientos que puedas ver. El rastro empieza con el primer Lo vi.'))); return; }
    const t = thing; const steps = trail(book, t.id, asker.id).reverse();
    const list = h('ol', { class: 'trail', reversed: true });
    steps.forEach((s, i) => list.append(entry(s, i === 0)));
    fill(body,
      h('p', { class: 'trail-last' }, h('strong', null, tr('Who had it last. ', 'Quién lo tuvo al último. ')), lastHadSentence(book, t, asker.id)),
      app.demo && t.id === 't7' ? h('p', { class: 'notice' }, tr('The little mystery of the demo: at home everybody says Iker lost the scissors. Read the trail from the bottom up.', 'El pequeño misterio de la demostración: en casa todos dicen que Iker perdió las tijeras. Lee el rastro de abajo hacia arriba.')) : null,
      list,
      h('p', { class: 'hint' }, tr('“Who” is the person signed in on the phone that reported it, or a house camera. It is never guessed from a picture, and no faces are recognised.', '“Quién” es la persona con sesión en el celular que avisó, o una cámara de la casa. Nunca se adivina de una foto, y no se reconocen caras.')));
  };

  const entry = (s: Sighting, newest: boolean): HTMLElement => {
    const who = byName(book, s); const colour = s.by.kind === 'member' ? book.members.find(m => m.id === s.by.id)?.colour : '#5d6470';
    const what = s.what === 'took' ? tr('took it', 'lo tomó') : s.what === 'left' ? tr('left it', 'lo dejó') : tr('saw it', 'lo vio');
    const li = h('li', { class: `trail-step is-${s.what}${newest ? ' is-newest' : ''}` },
      h('p', { class: 'trail-when' }, clock(s.at), h('span', null, ` (${ago(Date.now() - s.at)})`)),
      h('p', { class: 'trail-who' }, h('span', { class: 'who-dot', style: { background: colour ?? '#888' }, 'aria-hidden': 'true' }), h('strong', null, who), ` ${what}`),
      s.place ? h('p', { class: 'trail-where' }, placeLine(book, s.place), ' ',
        h('span', { class: 'trail-how' }, s.place.doubt > 0.35 ? tr(`Estimated, ${metres(s.place.doubt)}: `, `Estimado, ${metres(s.place.doubt)}: `) : tr(`Measured, ${metres(s.place.doubt)}: `, `Medido, ${metres(s.place.doubt)}: `), howWords(s.place.how), '.')) : h('p', { class: 'trail-where' }, tr('No place: it went with this person.', 'Sin lugar: se fue con esta persona.')),
      s.note ? h('p', { class: 'slip-note' }, `“${noteIn(s.note)}”`) : null);
    if (s.place) {
      const box = h('div', { class: 'trail-evidence' });
      li.append(h('button', { class: 'link', type: 'button', onclick: () => {
        ctx.view.setFocus({ thing: thing as Thing, answer: answerFor(book, thing as Thing, asker.id), sighting: s });
        if (!box.childElementCount) { const ev = evidence(ctx.view, book, s); box.append(ev ?? h('p', { class: 'hint' }, tr('No picture was kept with this entry.', 'No se guardó foto con esta entrada.'))); }
      } }, tr('Show this place and its picture', 'Mostrar este lugar y su foto')), box);
    }
    return li;
  };

  const sel = h('select', { class: 'as-select', 'aria-label': tr('Thing', 'Cosa'), onchange: () => { thing = book.things.find(t => t.id === sel.value); if (thing) { app.focus = { thing, answer: answerFor(book, thing, asker.id) }; ctx.view.setFocus(app.focus); } draw(); } },
    withTrail.map(t => h('option', { value: t.id, selected: t === thing }, cap(thingName(book, t)))));
  more(el, h('h1', null, tr('Trail', 'Rastro')),
    h('p', { class: 'lede' }, tr('A record of what was reported, not a verdict about anybody.', 'Un registro de lo que se reportó, no un veredicto sobre nadie.')),
    withTrail.length ? h('label', { class: 'as-row' }, h('span', null, tr('Trail of ', 'Rastro de ')), sel) : null, body);
  if (thing && (!app.focus || app.focus.thing !== thing)) { app.focus = { thing, answer: answerFor(book, thing, asker.id) }; }
  ctx.view.setFocus(app.focus);
  draw();
  return { el, stage: !ctx.phone };
}
