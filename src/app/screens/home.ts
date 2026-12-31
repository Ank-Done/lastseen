// Ask the house. The first thing a stranger sees: a furnished demo house and one question to try.
import type { Answer, Thing } from '../../model';
import { answerFor, currentPlaces, wantsWho, whereIs } from '../answer';
import { demoQuestions } from '../demo';
import { announce, h } from '../dom';
import { ago, tr } from '../i18n';
import { answerSentence, lastHadSentence, slip, stateLabel, thingName } from '../say';
import type { Screen, Ctx } from '../shell';
import { app, changed, hasOwn, me, openDemo, openOwn } from '../state';

let lastQuestion = '';

export function homeScreen(ctx: Ctx): Screen {
  const book = app.book; const asker = me();
  const el = h('div', { class: 'screen screen-home' });

  if (app.demo) {
    el.append(h('p', { class: 'demo-note' },
      h('strong', null, tr('Demo house. ', 'Casa de demostración. ')),
      tr('Casa Quintanar and its family are invented, and so is their week of sightings. ', 'La Casa Quintanar y su familia son inventadas, igual que su semana de avistamientos. '),
      h('button', { class: 'link', type: 'button', onclick: () => { openOwn(); ctx.go('house'); if (!app.demo) ctx.refresh(); } }, hasOwn() ? tr('Open your own house', 'Abrir tu casa') : tr('Set up your own house', 'Preparar tu casa'))));
  } else {
    el.append(h('p', { class: 'demo-note' }, book.house.name || tr('Your house', 'Tu casa'), '. ',
      h('button', { class: 'link', type: 'button', onclick: () => { openDemo(); ctx.go(''); } }, tr('Back to the demo house', 'Volver a la casa de demostración'))));
  }

  el.append(h('p', { class: 'what-it-is' }, tr('Lastseen remembers where the things of a home were last seen and who put them there, for everybody who lives in it.', 'Lastseen recuerda dónde se vieron por última vez las cosas de una casa y quién las dejó ahí, para todos los que viven en ella.')),
    h('h1', { class: 'ask-title' }, tr('What are you looking for?', '¿Qué estás buscando?')));

  const input = h('input', {
    class: 'ask-input', type: 'text', name: 'q', autocomplete: 'off', enterkeyhint: 'search', value: lastQuestion,
    placeholder: tr('Where are the keys?', '¿Dónde están las llaves?'), 'aria-label': tr('Your question about a thing', 'Tu pregunta sobre una cosa'),
  });
  const out = h('div', { class: 'ask-answer', 'aria-live': 'off' });

  const show = (a: Answer, who: boolean, thing?: Thing): void => {
    const t = thing ?? (a.state === 'measured' || a.state === 'estimated' || a.state === 'with-somebody' ? a.thing : undefined);
    app.focus = t ? { thing: t, answer: a } : undefined;
    ctx.view.setFocus(app.focus);
    out.replaceChildren(slip(ctx.view, a, asker.id, {
      who,
      guide: () => ctx.go('find'),
      trail: () => ctx.go('trail'),
      pick: c => { input.value = thingName(book, c); show(answerFor(book, c, asker.id), who); },
    }));
    announce(`${stateLabel(a)}. ${answerSentence(book, a)}${who && t ? ' ' + lastHadSentence(book, t, asker.id) : ''}`);
    if (ctx.phone) out.scrollIntoView({ block: 'start', behavior: 'auto' });
  };
  const ask = (text: string): void => {
    lastQuestion = text; input.value = text;
    if (!text.trim()) return;
    show(whereIs(book, text, asker.id), wantsWho(text));
  };

  el.append(h('form', { class: 'ask-form', onsubmit: (e: Event) => { e.preventDefault(); ask(input.value); } },
    input, h('button', { class: 'btn btn-main', type: 'submit' }, tr('Ask', 'Preguntar'))));

  if (app.demo) {
    el.append(h('div', { class: 'chips', role: 'group', 'aria-label': tr('Questions to try', 'Preguntas para probar') },
      demoQuestions().map(q => h('button', { class: 'chip', type: 'button', onclick: () => ask(tr(q.en, q.es)) }, tr(q.en, q.es)))));
  }
  el.append(out);

  // Everything this person may know about, as a plain list: the house without the 3D.
  const rows = currentPlaces(book, asker.id);
  if (rows.length) {
    const list = h('ul', { class: 'thing-list' });
    for (const { thing, answer } of rows) {
      const when = answer.state === 'unknown' || answer.state === 'ask-which' ? '' : ago(answer.ageMs);
      list.append(h('li', null, h('button', { type: 'button', class: `thing-row is-${answer.state}`, onclick: () => { input.value = thingName(book, thing); lastQuestion = input.value; show(answer, false, thing); } },
        h('span', { class: 'thing-dot', style: { background: thing.colour ?? '#888' }, 'aria-hidden': 'true' }),
        h('span', { class: 'thing-name' }, thingName(book, thing)),
        h('span', { class: 'thing-state' }, stateLabel(answer), when ? `, ${when}` : ''))));
    }
    el.append(h('h2', { class: 'list-title' }, tr('Everything with a label', 'Todo lo que tiene etiqueta')), list);
  } else if (!app.demo) {
    el.append(h('p', { class: 'empty' }, tr('Nothing is registered yet. Print marks, scan the rooms and register your things in ', 'Todavía no hay nada registrado. Imprime marcas, escanea los cuartos y registra tus cosas en '),
      h('button', { class: 'link', type: 'button', onclick: () => ctx.go('house') }, tr('My house', 'Mi casa')), '.'));
  }

  if (book.members.length > 1) {
    const sel = h('select', { class: 'as-select', onchange: () => { app.book.meId = sel.value; app.focus = undefined; changed(); ctx.go(''); } },
      book.members.map(m => h('option', { value: m.id, selected: m.id === asker.id }, `${m.name} (${rightsWord(m.rights)})`)));
    el.append(h('label', { class: 'as-row' }, h('span', null, tr('Looking as ', 'Viendo como ')), sel,
      h('small', null, tr('Each person sees only what they may know.', 'Cada persona ve solo lo que le corresponde saber.'))));
  }

  ctx.view.onPick = id => { const t = book.things.find(x => x.id === id); if (t) { input.value = thingName(book, t); lastQuestion = input.value; show(answerFor(book, t, asker.id), false); } };
  if (app.focus) show(app.focus.answer, wantsWho(lastQuestion), app.focus.thing);
  return { el, stage: true, leave: () => { ctx.view.onPick = undefined; } };
}

export const rightsWord = (r: string): string => r === 'owner' ? tr('owner', 'dueña o dueño') : r === 'guest' ? tr('guest', 'visita') : tr('member', 'integrante');
