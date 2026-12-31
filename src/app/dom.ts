// A very small way to build DOM without a framework.
type Child = Node | string | number | false | null | undefined | Child[];
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'dataset' && typeof v === 'object') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list' && k !== 'form') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, kids);
  return el;
}

function add(el: Element, kids: Child[]): void {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : String(k));
  }
}

const SVG = 'http://www.w3.org/2000/svg';
export function s(tag: string, attrs?: Record<string, string | number | undefined | false>, ...kids: (Node | string | null | false | undefined)[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== false) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.append(k);
  return el;
}

export function clear(el: Element): void { el.replaceChildren(); }
/** Replaces what is inside; nulls and false are skipped, as in `h`. */
export function fill(el: Element, ...kids: Child[]): void { el.replaceChildren(); add(el, kids); }
/** Adds to the end; nulls and false are skipped, as in `h`. */
export function more(el: Element, ...kids: Child[]): void { add(el, kids); }

let live: HTMLElement | undefined;
/** Says a short line to screen readers without moving focus. */
export function announce(text: string): void {
  if (!live) {
    live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    document.body.append(live);
  }
  live.textContent = '';
  const target = live;
  setTimeout(() => { target.textContent = text; }, 40);
}

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const isPhone = (): boolean => typeof matchMedia === 'function' && matchMedia('(max-width: 760px)').matches;

/** A question that stops the page until it is answered. Escape and the second button both mean no. */
export function askYesNo(title: string, body: Child[], yes: string, no: string, danger = false): Promise<boolean> {
  return new Promise(resolve => {
    const done = (v: boolean): void => { box.close(); box.remove(); resolve(v); };
    const box = h('dialog', { class: 'ask', oncancel: (e: Event) => { e.preventDefault(); done(false); } },
      h('h2', null, title), h('div', { class: 'ask-body' }, body),
      h('div', { class: 'ask-buttons' },
        h('button', { class: 'btn', type: 'button', onclick: () => done(false) }, no),
        h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-main'}`, type: 'button', onclick: () => done(true) }, yes)));
    document.body.append(box);
    if (typeof box.showModal === 'function') box.showModal(); else box.setAttribute('open', '');
  });
}

/** Hands a file to the person: the share sheet of a phone when it takes files, otherwise a download. */
export async function giveFile(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (isPhone() && nav.canShare?.({ files: [file] })) { try { await nav.share({ files: [file], title: name }); return; } catch { /* closed the sheet: fall back to a download */ } }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
