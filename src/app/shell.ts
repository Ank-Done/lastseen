// The frame around every screen: the house on stage, a panel of words beside it, and the way between screens.
import type { HouseTools } from '../agent/house-tools';
import { h, isPhone } from './dom';
import { houseTools } from './house-tools-impl';
import { ownTools } from './own';
import { picturesToModel } from './screens/privacy';
import { getLang, setLang, tr } from './i18n';
import { forgetPictures } from './say';
import { showStoredScan } from './scan';
import { mountAlerts } from './screens/alerts';
import { ensureChat } from './screens/talk';
import { addSighting, app, me, onChange } from './state';
import { HouseView } from './view3d';

export interface Ctx {
  view: HouseView; go: (route: string) => void; phone: boolean; refresh: () => void;
  /** The house as the agents may use it, for whoever is looking at this device. */
  tools: HouseTools;
}
export interface Screen { el: HTMLElement; /** Show the 3D house beside (laptop) or above (phone) the panel. */ stage: boolean; leave?: () => void }
export type ScreenMaker = (ctx: Ctx) => Screen;

const routes = new Map<string, { make: ScreenMaker; name: () => string; bar?: boolean }>();
export function route(id: string, name: () => string, make: ScreenMaker, bar = false): void { routes.set(id, { make, name, bar }); }

export function start(root: HTMLElement): Ctx {
  document.documentElement.lang = getLang();
  const stage = h('section', { class: 'stage', 'aria-label': tr('The house', 'La casa') });
  const panel = h('main', { class: 'panel', id: 'panel', tabIndex: -1 });
  const rail = h('nav', { class: 'rail', 'aria-label': tr('Screens', 'Pantallas') });
  const bar = h('nav', { class: 'bar', 'aria-label': tr('Screens', 'Pantallas') });
  root.append(h('a', { class: 'skip', href: '#panel' }, tr('Skip to the content', 'Saltar al contenido')), rail, stage, panel, bar);

  const view = new HouseView(stage);
  let current: Screen | undefined; let shownBook: typeof app.book | undefined; let shownMe = '';
  // '#agent-chat' is the address other programs look for to open the assistant; it is the same screen as '#/talk'.
  const here = (): string => { const r = location.hash.replace(/^#\/?/, ''); return r === 'agent-chat' ? 'talk' : routes.has(r) ? r : ''; };

  const ctx: Ctx = {
    view, phone: isPhone(),
    go: r => { if (here() === r) render(); else location.hash = r ? `#/${r}` : '#/'; },
    refresh: () => render(),
    tools: undefined as unknown as HouseTools,
  };
  // The demo house answers from the small copy in this folder. Your own house answers from its record in
  // src/circle; the screen parts (guide, map, where the phone is) are the same for both.
  const small = houseTools({
    showThing: (thing, answer) => { app.focus = { thing, answer }; view.setFocus(app.focus); },
    showRoom: room => { let x = 0, z = 0; for (const p of room.floor) { x += p[0]; z += p[1]; } view.flyTo([x / room.floor.length, 0, z / room.floor.length], 1.5); },
    // Beside the chat on a wide screen the guide is drawn on the house, so the conversation stays in sight;
    // everywhere else the Find screen is the guide.
    openGuide: (thing, answer) => {
      app.focus = { thing, answer };
      if (here() === 'talk' && !isPhone() && (answer.state === 'measured' || answer.state === 'estimated')) {
        view.setFocus(app.focus, false); view.setPerson(app.person);
        view.frame([app.person.at[0], 0, app.person.at[1]], answer.last.place.at);
      } else ctx.go('find');
    },
    closeGuide: () => { if (here() === 'find') ctx.go(''); else { view.setPerson(undefined); view.overview(true); } },
    cameraView: () => here() === 'find' && document.body.classList.contains('eye-view'),
  });
  const now = (): HouseTools => (app.demo ? undefined : ownTools(small, picturesToModel)) ?? small;
  ctx.tools = new Proxy(small, { get: (_t, key) => { const t = now(); const v = (t as unknown as Record<string | symbol, unknown>)[key]; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v; } });
  // The runtime's site actions (src/agent/entry.ts) read the tools from here; without them they use their own demo.
  const shared = ((globalThis as { __lastseen?: { tools?: HouseTools; view?: HouseView; add?: typeof addSighting; reliefCheck?: (show?: string) => Promise<unknown> } }).__lastseen ??= {});
  shared.tools = ctx.tools;
  // For checks from outside the page (pictures of the model from close by).
  shared.view = view; shared.add = addSighting;
  // A measurement for check scripts; its code is fetched only when one calls it.
  shared.reliefCheck = async (show?: string) => (await import('./relief-check')).reliefCheck(view, app.book, show);

  function nav(): void {
    const at = here();
    const link = (id: string, cls = ''): HTMLElement => h('a', { href: id === 'talk' ? '#agent-chat' : id ? `#/${id}` : '#/', class: `nav-link ${cls}`, 'aria-current': at === id ? 'page' : undefined }, routes.get(id)?.name() ?? id);
    const lang = h('button', { class: 'lang', type: 'button', lang: getLang() === 'en' ? 'es' : 'en', onclick: () => {
      // The whole page, the assistant's panel included, is built in one language: start it again in the other.
      setLang(getLang() === 'en' ? 'es' : 'en');
      const url = new URL(location.href); url.searchParams.delete('lang');
      if (url.search !== location.search) location.replace(url.href); else location.reload();
    } },
      // On a small phone there is only room for the two letters; readers of the screen still get the word.
      h('span', { class: 'lang-word' }, getLang() === 'en' ? 'Español' : 'English'), h('span', { class: 'lang-short', 'aria-hidden': 'true' }, getLang() === 'en' ? 'ES' : 'EN'));
    rail.replaceChildren(
      h('a', { class: 'brand', href: '#/' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), 'Lastseen'),
      h('div', { class: 'rail-links' }, [...routes.entries()].map(([id, r]) => link(id, `${id === 'seen' ? 'is-seen' : ''}${r.bar ? ' in-bar' : ''}`))),
      lang);
    bar.replaceChildren(...[...routes.entries()].filter(([, r]) => r.bar).map(([id]) => link(id, id === 'seen' ? 'is-seen' : '')));
  }

  function render(): void {
    current?.leave?.();
    ctx.phone = isPhone();
    if (shownBook !== app.book || shownMe !== me().id + getLang()) {
      // Another person looking means another house to draw: their rooms only. Pictures drawn for one are not kept for the next.
      forgetPictures(); view.setBook(app.book, me().id);
      if (!app.demo && app.book.house.scan.mesh) void showStoredScan(view);
      shownBook = app.book; shownMe = me().id + getLang();
    }
    view.setMode('orbit'); view.setPerson(undefined); view.onFrame = undefined;
    const r = routes.get(here()) ?? routes.get('');
    if (!r) return;
    current = r.make(ctx);
    document.body.dataset.route = here() || 'ask';
    document.body.classList.toggle('no-stage', !current.stage);
    panel.replaceChildren(current.el);
    panel.scrollTop = 0;
    document.title = `${r.name()} · Lastseen`;
    nav();
    view.resize();
  }

  addEventListener('hashchange', () => { render(); if (ctx.phone) scrollTo(0, 0); panel.focus({ preventScroll: true }); });
  onChange(() => { view.refreshThings(me().id); });

  // Other parts of the page may ask for the same by event (lastseen:show, lastseen:guide).
  addEventListener('lastseen:show', e => {
    const d = (e as CustomEvent<{ thingId?: string; roomId?: string }>).detail ?? {};
    if (d.thingId) void ctx.tools.showOnMap({ thingId: d.thingId }); else if (d.roomId) void ctx.tools.showOnMap({ roomId: d.roomId });
  });
  addEventListener('lastseen:guide', e => {
    const d = (e as CustomEvent<{ thingId?: string }>).detail ?? {};
    if (d.thingId) void ctx.tools.startGuide(d.thingId);
  });

  render();
  mountAlerts(ctx);
  ensureChat(ctx);
  return ctx;
}
