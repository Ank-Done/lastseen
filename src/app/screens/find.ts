// Find: the way to a thing. Words first, then an arrow, the plan with you in it, and the camera view with the
// spot drawn over it. Where you stand lives only in memory.
import type { Place, Thing } from '../../model';
import { answerFor, currentPlaces } from '../answer';
import { askMotion, startAr } from '../ar';
import { lastFix } from '../house-tools-impl';
import { knownCodes } from '../ports';
import type { ArSession } from '../ar';
import { announce, h, more, s } from '../dom';
import { metres, tr } from '../i18n';
import { plan } from '../map2d';
import { stateLabel, thingName } from '../say';
import type { Ctx, Screen } from '../shell';
import { app, me } from '../state';
import { bearing, guideWords, roomAt } from '../words';

export function findScreen(ctx: Ctx): Screen {
  const book = app.book; const asker = me();
  const el = h('div', { class: 'screen screen-find' });
  let ar: ArSession | undefined; let eye = false; let lastSaid = '';
  const leave = (): void => { ar?.stop(); ar = undefined; ctx.view.onFrame = undefined; removeEventListener('keydown', onKey); document.body.classList.remove('eye-view'); };

  const a = app.focus?.answer;
  const place: Place | undefined = a && (a.state === 'measured' || a.state === 'estimated') ? a.last.place : undefined;
  const thing: Thing | undefined = app.focus?.thing;

  if (!thing || !place) {
    const rows = currentPlaces(book, asker.id).filter(r => r.answer.state === 'measured' || r.answer.state === 'estimated');
    more(el, h('h1', null, tr('Find a thing', 'Encontrar una cosa')),
      thing && a ? h('p', { class: 'notice' }, tr(`${thingName(book, thing)}: ${stateLabel(a).toLowerCase()}. There is no place to guide you to.`, `${thingName(book, thing)}: ${stateLabel(a).toLowerCase()}. No hay un lugar al cual llevarte.`)) : null,
      rows.length ? h('p', { class: 'lede' }, tr('Choose what you are looking for.', 'Elige lo que estás buscando.')) : h('p', { class: 'empty' }, tr('No thing has a known place yet. Report one with Seen it.', 'Ninguna cosa tiene lugar conocido todavía. Avisa de una con Lo vi.')),
      h('ul', { class: 'thing-list' }, rows.map(({ thing: t, answer }) => h('li', null, h('button', { type: 'button', class: `thing-row is-${answer.state}`, onclick: () => { app.focus = { thing: t, answer: answerFor(book, t, asker.id) }; ctx.refresh(); } },
        h('span', { class: 'thing-dot', style: { background: t.colour ?? '#888' }, 'aria-hidden': 'true' }), h('span', { class: 'thing-name' }, thingName(book, t)), h('span', { class: 'thing-state' }, stateLabel(answer)))))));
    return { el, stage: !ctx.phone, leave };
  }

  const goal = { at: place.at, doubt: place.doubt };
  const words = h('p', { class: 'guide-words', 'aria-live': 'off' });
  const arrow = s('svg', { viewBox: '0 0 24 24', class: 'dial-arrow' }, s('path', { d: 'M12 1.5 20.5 13h-5.6v9.5H9.1V13H3.5Z' }));
  const dial = h('div', { class: 'dial', 'aria-hidden': 'true' }, arrow);
  const planBox = h('div', { class: 'plan-box', tabIndex: 0, role: 'group', 'aria-label': tr('Plan. Tap where you stand. Arrow keys: left and right turn you, up walks one step.', 'Plano. Toca donde estás parado. Flechas: izquierda y derecha te giran, arriba avanza un paso.') });
  const arBox = h('div', { class: 'ar-box', hidden: true });

  const update = (speak = false): void => {
    const p = app.person;
    const line = guideWords(book, p, place.at, place.doubt);
    words.textContent = line;
    const b = bearing(p, place.at);
    arrow.style.transform = `rotate(${(-b * 180 / Math.PI).toFixed(1)}deg)`;
    planBox.replaceChildren(plan(book, { askerId: asker.id, place, person: p, onTap: (x, z) => { app.person = { ...app.person, at: [x, z] }; update(true); } }));
    ctx.view.setPerson(p);
    if (speak && line !== lastSaid) { lastSaid = line; announce(line); }
  };
  const turn = (d: number): void => { app.person = { ...app.person, heading: app.person.heading + d }; update(true); };
  const walk = (): void => {
    const p = app.person; const nx = p.at[0] + Math.sin(p.heading) * 0.7, nz = p.at[1] + Math.cos(p.heading) * 0.7;
    if (book.house.rooms.length === 0 || roomAt(book.house.rooms, nx, nz)) app.person = { ...p, at: [nx, nz] };
    update(true);
  };
  function onKey(e: KeyboardEvent): void {
    if (!(e.target instanceof HTMLElement) || !planBox.contains(e.target) && e.target !== planBox) return;
    if (e.key === 'ArrowLeft') turn(Math.PI / 8); else if (e.key === 'ArrowRight') turn(-Math.PI / 8); else if (e.key === 'ArrowUp') walk(); else return;
    e.preventDefault();
  }
  addEventListener('keydown', onKey);

  const camBtn = h('button', { class: 'btn btn-main', type: 'button', 'aria-pressed': 'false', onclick: () => void toggleCamera() }, tr('Camera view', 'Vista de cámara'));
  async function toggleCamera(): Promise<void> {
    if (app.demo) {
      // The demo house has no printed marks around you, so the "camera" is the model seen through your eyes.
      eye = !eye; camBtn.setAttribute('aria-pressed', String(eye));
      document.body.classList.toggle('eye-view', eye);
      ctx.view.setMode(eye ? 'eye' : 'orbit', app.person);
      if (!eye) { ctx.view.setPerson(app.person); ctx.view.frame([app.person.at[0], 0, app.person.at[1]], goal.at); }
      eyeNote.hidden = !eye;
      ctx.view.resize();
      return;
    }
    if (ar) { ar.stop(); ar = undefined; arBox.hidden = true; arBox.replaceChildren(); camBtn.setAttribute('aria-pressed', 'false'); return; }
    await askMotion(); // must happen inside this tap on iPhone
    ar = await startAr({
      target: () => goal, anchors: book.house.anchors, known: knownCodes(book.house, book.things),
      onFix: (pos, heading, doubt) => { lastFix.at = Date.now(); lastFix.doubt = doubt; lastFix.how = 'anchor'; app.person = { at: [pos[0], pos[2]], heading }; update(true); },
    });
    arBox.replaceChildren(ar.el); arBox.hidden = false; camBtn.setAttribute('aria-pressed', 'true');
  }
  const eyeNote = h('p', { class: 'notice', hidden: true }, tr('Demo view: the model seen through your eyes. In your own house this is your phone’s camera, placed by the wall marks and held steady by the motion sensors.', 'Vista de demostración: la maqueta vista desde tus ojos. En tu casa esto es la cámara de tu celular, ubicada por las marcas de pared y sostenida por los sensores de movimiento.'));

  el.append(
    h('h1', null, tr(`The way to the ${thingName(book, thing)}`, `Cómo llegar: ${thingName(book, thing)}`)),
    h('div', { class: 'guide-top' }, dial, words),
    h('p', { class: 'hint' }, place.doubt > 0.35
      ? tr(`This place is only estimated (${metres(place.doubt)}). The broken circle is where to look.`, `Este lugar solo es estimado (${metres(place.doubt)}). El círculo punteado es donde buscar.`)
      : tr(`Measured to within ${metres(place.doubt)}.`, `Medido con ${metres(place.doubt)} de margen.`)),
    h('div', { class: 'guide-controls' },
      h('button', { class: 'btn', type: 'button', onclick: () => turn(Math.PI / 8) }, tr('Turn left', 'Girar a la izquierda')),
      h('button', { class: 'btn', type: 'button', onclick: walk }, tr('Step forward', 'Dar un paso')),
      h('button', { class: 'btn', type: 'button', onclick: () => turn(-Math.PI / 8) }, tr('Turn right', 'Girar a la derecha'))),
    planBox,
    h('p', { class: 'hint' }, app.demo
      ? tr('Tap the plan to stand somewhere else. In your own house the phone finds you by the wall marks it sees.', 'Toca el plano para pararte en otro lado. En tu casa el celular te ubica por las marcas de pared que ve.')
      : tr('Tap the plan where you stand, or open the camera view and show the phone a wall mark.', 'Toca el plano donde estás, o abre la vista de cámara y muéstrale una marca de pared al celular.')),
    h('div', { class: 'slip-actions' }, camBtn, h('button', { class: 'btn', type: 'button', onclick: () => { app.focus = undefined; ctx.view.setFocus(undefined); ctx.refresh(); } }, tr('Find something else', 'Buscar otra cosa'))),
    eyeNote, arBox,
  );
  ctx.view.setFocus(app.focus, false);
  update();
  ctx.view.frame([app.person.at[0], 0, app.person.at[1]], place.at);
  return { el, stage: true, leave };
}
