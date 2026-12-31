// The assistant. The agents' own panel is mounted here (with its consent cards and model settings); the house
// beside it moves while they answer. When this build has no assistant, the same questions are answered straight
// from the record, and the screen says so.
import { wantsWho } from '../answer';
import { announce, h } from '../dom';
import { getLang, tr } from '../i18n';
import { loadAgent } from '../ports';
import type { Assistant } from '../ports';
import { answerSentence, lastHadSentence, stateLabel } from '../say';
import type { Ctx, Screen } from '../shell';
import { app, me } from '../state';

let host: HTMLElement | undefined; let assistant: Assistant | undefined;

async function mount(ctx: Ctx, el: HTMLElement): Promise<void> {
  const part = await loadAgent();
  if (part?.mountAssistant) {
    try { assistant = await part.mountAssistant(el, ctx.tools, { lang: getLang() }); actionFirst(el); return; } catch (e) { console.warn('assistant did not mount', e); }
  }
  plainChat(ctx, el);
}

/** What can be done comes first: the panel's own explanation is kept, word for word, behind "How this works". */
function actionFirst(el: HTMLElement): void {
  const section = el.querySelector('.assistant'); if (!section) return;
  const words = [...section.querySelectorAll(':scope > p:not([role="status"])')];
  if (words.length) section.append(h('details', { class: 'how' }, h('summary', null, tr('How this works', 'Cómo funciona')), words));
  // The first button stands above the status line (the same element, so what it announces later is still heard).
  const status = section.querySelector(':scope > p[role="status"]');
  const first = [...section.children].find(c => c !== status && (c.matches('button') || !!c.querySelector('button')) && !c.matches('details'));
  if (status && first && (status.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) first.after(status);
}

/** Questions answered by the page itself, from the same tools the agents get. No language model, no key. */
function plainChat(ctx: Ctx, el: HTMLElement): void {
  const log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite', 'aria-label': tr('Conversation', 'Conversación') });
  const input = h('input', { class: 'ask-input', type: 'text', autocomplete: 'off', placeholder: tr('Who had the scissors last?', '¿Quién tuvo las tijeras al último?'), 'aria-label': tr('Your message', 'Tu mensaje') });
  const say = (who: 'you' | 'house', text: string): void => { log.append(h('p', { class: `chat-line is-${who}` }, text)); log.scrollTop = log.scrollHeight; };
  const answer = async (text: string): Promise<void> => {
    say('you', text);
    const a = await ctx.tools.whereIs(text);
    let line = `${stateLabel(a)}. ${answerSentence(app.book, a)}`;
    if (a.state === 'measured' || a.state === 'estimated' || a.state === 'with-somebody') {
      if (wantsWho(text)) line += ' ' + lastHadSentence(app.book, a.thing, me().id);
      if (a.state !== 'with-somebody') await ctx.tools.showOnMap({ thingId: a.thing.id });
    }
    say('house', line); announce(line);
  };
  el.replaceChildren(
    h('p', { class: 'notice' }, tr('This copy of the page has no assistant runtime, so no language model is involved here: the page answers by itself from the record of sightings, with the same rights as everywhere else.', 'Esta copia de la página no trae el asistente, así que aquí no interviene ningún modelo de lenguaje: la página responde sola con el registro de avistamientos, con los mismos permisos que en todo lo demás.')),
    log,
    h('form', { class: 'ask-form', onsubmit: (e: Event) => { e.preventDefault(); const t = input.value.trim(); if (t) { input.value = ''; void answer(t); } } },
      input, h('button', { class: 'btn btn-main', type: 'submit' }, tr('Send', 'Enviar'))));
}

/** Kept out of sight while another screen is open, so the conversation and the runtime stay alive. */
let shelf: HTMLElement | undefined;

/** Mounts the assistant once, at the start of the page, so its box exists before anybody opens the screen. */
export function ensureChat(ctx: Ctx): HTMLElement {
  if (!host) {
    host = h('div', { id: 'agent-chat', class: 'agent-chat' });
    shelf = h('div', { class: 'chat-shelf', hidden: true }, host);
    document.body.append(shelf);
    void mount(ctx, host);
  }
  return host;
}

export function talkScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'screen screen-talk' });
  const chat = ensureChat(ctx);
  assistant?.setTools?.(ctx.tools);
  el.append(h('h1', null, tr('Assistant', 'Asistente')),
    chat);
  return { el, stage: !ctx.phone, leave: () => { shelf?.append(chat); } };
}
