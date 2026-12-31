// Printing marks and labels at their true size. The page carries a ruler: if it does not measure 10 cm on paper,
// the printer shrank the page and the marks would give wrong distances.
import { h, s } from './dom';
import { tr } from './i18n';
import { markSvg } from './ports';

export interface PrintItem { kind: 'anchor' | 'thing'; id: string; size: number; name: string }

function ruler(): HTMLElement {
  const svg = s('svg', { width: '104mm', height: '8mm', viewBox: '-2 -1 104 8' }, s('line', { x1: 0, y1: 0, x2: 100, y2: 0, stroke: '#000', 'stroke-width': 0.3 }));
  for (let i = 0; i <= 10; i++) svg.append(s('line', { x1: i * 10, y1: 0, x2: i * 10, y2: i % 5 === 0 ? 6 : 3.5, stroke: '#000', 'stroke-width': 0.3 }));
  return h('div', { class: 'print-ruler' }, svg,
    h('p', null, tr('Check with a ruler: this line is exactly 10 cm. If it is not, print again at 100 % (“actual size”), not “fit to page”.', 'Comprueba con una regla: esta línea mide exactamente 10 cm. Si no, imprime de nuevo al 100 % (“tamaño real”), no “ajustar a la página”.')));
}

/** A mark as a picture element at its size in millimetres. As an image, nothing inside the drawing can run. */
export async function markImage(it: PrintItem): Promise<HTMLElement> {
  const m = await markSvg(it.kind, it.id, it.size, it.name);
  const img = h('img', { alt: tr(`Mark “${it.name}”`, `Marca “${it.name}”`), src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(m.svg)}` });
  img.style.width = `${m.widthMm}mm`; img.style.height = `${m.heightMm}mm`;
  return h('div', { class: `print-mark is-${it.kind}` }, img);
}

/** Builds the sheet (kept off screen) and returns it; `window.print()` then prints only this. */
export async function buildSheet(items: PrintItem[], title: string): Promise<HTMLElement> {
  document.getElementById('print-root')?.remove();
  const root = h('div', { id: 'print-root', class: 'print-root' });
  const grid = h('div', { class: 'print-grid' });
  for (const it of items) grid.append(await markImage(it));
  root.append(h('h1', null, title), ruler(), grid, h('p', { class: 'print-foot' }, items.some(i => i.kind === 'anchor')
    ? tr('Wall marks: stick each one flat, at about eye height, where it is not covered. Two or more per room, and one that can be seen together with a mark of the next room.', 'Marcas de pared: pega cada una plana, más o menos a la altura de los ojos, donde nada la tape. Dos o más por cuarto, y una que se vea junto con una marca del cuarto de al lado.')
    : tr('Labels: cut them out and stick one on each thing, flat and visible.', 'Etiquetas: recórtalas y pega una en cada cosa, plana y visible.')));
  document.body.append(root);
  return root;
}

export async function printItems(items: PrintItem[], title: string): Promise<void> {
  await buildSheet(items, title);
  // Images of the marks must be decoded before the print dialog takes its snapshot.
  await Promise.all([...document.querySelectorAll<HTMLImageElement>('#print-root img')].map(i => i.decode().catch(() => undefined)));
  window.print();
}
