// The plan of the house from above, as a drawing that works on any phone and reads well in print.
import type { Place } from '../model';
import { currentPlaces, seenParts } from './answer';
import { s } from './dom';
import { tr } from './i18n';
import { PIGMENTS } from './view3d';
import type { Person } from './words';
import { centre, roomName } from './words';
import type { Book } from './world';

export interface PlanOptions {
  askerId: string;
  place?: Place;
  person?: Person;
  /** Called with house metres when the plan is tapped. */
  onTap?: (x: number, z: number) => void;
  labels?: boolean;
}

export function bounds(book: Book, rooms = book.house.rooms): { x0: number; z0: number; x1: number; z1: number } {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const r of rooms) for (const [x, z] of r.floor) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  if (!isFinite(x0)) return { x0: -2, z0: -2, x1: 2, z1: 2 };
  return { x0, z0, x1, z1 };
}

export function plan(book: Book, o: PlanOptions): SVGSVGElement {
  const seen = seenParts(book, o.askerId);
  const b = bounds(book, seen.rooms); const pad = 0.5;
  const svg = s('svg', {
    viewBox: `${b.x0 - pad} ${b.z0 - pad} ${b.x1 - b.x0 + 2 * pad} ${b.z1 - b.z0 + 2 * pad}`, class: 'plan', role: 'img',
    'aria-label': tr('Plan of the house from above', 'Plano de la casa visto desde arriba'),
  }) as SVGSVGElement;
  seen.rooms.forEach(room => {
    const i = book.house.rooms.indexOf(room);
    svg.append(s('polygon', { points: room.floor.map(p => p.join(',')).join(' '), fill: PIGMENTS[i % PIGMENTS.length], class: 'plan-room' }));
  });
  for (const f of seen.furniture) {
    svg.append(f.shape === 'plant'
      ? s('circle', { cx: (f.min[0] + f.max[0]) / 2, cy: (f.min[2] + f.max[2]) / 2, r: (f.max[0] - f.min[0]) / 2, class: 'plan-plant' })
      : s('rect', { x: f.min[0], y: f.min[2], width: f.max[0] - f.min[0], height: f.max[2] - f.min[2], rx: 0.04, class: 'plan-furniture' }));
  }
  seen.rooms.forEach(room => {
    const n = room.floor.length;
    for (let i = 0; i < n; i++) {
      const [ax, az] = room.floor[i] as [number, number]; const [bx, bz] = room.floor[(i + 1) % n] as [number, number];
      svg.append(s('line', { x1: ax, y1: az, x2: bx, y2: bz, class: 'plan-wall' }));
    }
  });
  // A door is a gap in the wall it stands in: a light stroke along the nearest wall.
  for (const d of seen.doors) {
    let best = Infinity, ux = 1, uz = 0;
    for (const room of seen.rooms) {
      const n = room.floor.length;
      for (let i = 0; i < n; i++) {
        const [ax, az] = room.floor[i] as [number, number]; const [bx, bz] = room.floor[(i + 1) % n] as [number, number];
        const len = Math.hypot(bx - ax, bz - az); if (len < 1e-6) continue;
        const ex = (bx - ax) / len, ez = (bz - az) / len;
        const t = Math.max(0, Math.min(len, (d.at[0] - ax) * ex + (d.at[1] - az) * ez));
        const gap = Math.hypot(d.at[0] - (ax + ex * t), d.at[1] - (az + ez * t));
        if (gap < best) { best = gap; ux = ex; uz = ez; }
      }
    }
    const half = d.width / 2;
    svg.append(s('line', { x1: d.at[0] - ux * half, y1: d.at[1] - uz * half, x2: d.at[0] + ux * half, y2: d.at[1] + uz * half, class: 'plan-door' }));
  }
  if (o.labels !== false) for (const room of seen.rooms) {
    const [cx, cz] = centre(room);
    const t = s('text', { x: cx, y: cz, class: 'plan-label' }); t.textContent = roomName(book, room);
    svg.append(t);
  }
  for (const { thing, answer } of currentPlaces(book, o.askerId)) {
    if (answer.state !== 'measured' && answer.state !== 'estimated') continue;
    const p = answer.last.place.at;
    svg.append(s('circle', { cx: p[0], cy: p[2], r: 0.09, fill: thing.colour ?? '#444', class: 'plan-thing' }));
  }
  if (o.place) {
    const [x, , z] = o.place.at; const est = o.place.doubt > 0.35;
    if (o.person) svg.append(s('line', { x1: o.person.at[0], y1: o.person.at[1], x2: x, y2: z, class: 'plan-way' }));
    svg.append(s('circle', { cx: x, cy: z, r: Math.max(o.place.doubt, 0.06), class: `plan-doubt ${est ? 'is-estimated' : 'is-measured'}` }));
    svg.append(s('circle', { cx: x, cy: z, r: 0.07, class: `plan-spot ${est ? 'is-estimated' : 'is-measured'}` }));
  }
  if (o.person) {
    const deg = (-o.person.heading * 180) / Math.PI; // screen y is z, so a turn towards +x is clockwise on the plan
    const g = s('g', { transform: `translate(${o.person.at[0]} ${o.person.at[1]}) rotate(${deg})`, class: 'plan-person' });
    g.append(s('path', { d: 'M0 0.42 L0.2 -0.12 L0 -0.02 L-0.2 -0.12 Z' }), s('circle', { r: 0.13 }));
    svg.append(g);
  }
  if (o.onTap) {
    const tap = o.onTap;
    svg.addEventListener('click', e => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const m = svg.getScreenCTM(); if (!m) return;
      const q = pt.matrixTransform(m.inverse()); tap(q.x, q.y);
    });
    svg.classList.add('is-tappable');
  }
  return svg;
}
