// My house: the five things to do once. Print marks, walk with the phone, draw the rooms, add a scan file if
// there is one, and give every thing a label. Each step says what it still needs.
import type { Points } from 'three';
import type { Room, Thing } from '../../model';
import { startAr } from '../ar';
import type { ArSession } from '../ar';
import { announce, fill, h, s } from '../dom';
import { tr } from '../i18n';
import { bounds } from '../map2d';
import { keepLenses, knownCodes, lensOf, loadSee, pictureFromFile } from '../ports';
import type { CodeHit, WalkPhoto } from '../ports';
import { dropScan, keepScan } from '../own';
import { buildSheet } from '../print';
import type { PrintItem } from '../print';
import type { Ctx, Screen } from '../shell';
import { place, pointsOf, poseOf, showFresh, showStoredScan } from '../scan';
import type { Fit } from '../scan';
import { setPendingJoin } from '../share';
import { app, changed, hasOwn, me, newId, openOwn, saveOwn, startOwn } from '../state';
import { restoreForm } from './privacy';
import { PIGMENTS } from '../view3d';

const THING_COLOURS = ['#e4007c', '#1f6fb5', '#2d7d5a', '#d98e04', '#6b3fa0', '#b5532d', '#0f8f8f', '#7a5c2e'];
const cm = (m: number): string => `${Math.round(m * 100)} cm`;

export function houseScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'screen screen-house' });
  let ar: ArSession | undefined;
  const leave = (): void => { ar?.stop(); ar = undefined; document.body.classList.remove('show-sheet'); };

  // A house of your own starts with two names; if this device already keeps one, it opens.
  const start = (): HTMLElement => {
    if (hasOwn()) return h('button', { class: 'btn btn-main', type: 'button', onclick: () => { if (openOwn()) ctx.refresh(); } }, tr('Open my house', 'Abrir mi casa'));
    const hn = h('input', { class: 'field', type: 'text', required: true, placeholder: tr('Name of the house', 'Nombre de la casa'), 'aria-label': tr('Name of the house', 'Nombre de la casa') });
    const mn = h('input', { class: 'field', type: 'text', required: true, placeholder: tr('Your name', 'Tu nombre'), 'aria-label': tr('Your name', 'Tu nombre'), autocomplete: 'given-name' });
    const out = h('p', { class: 'notice', role: 'status', hidden: true });
    return h('form', { class: 'row-form', onsubmit: (e: Event) => {
      e.preventDefault(); if (!hn.value.trim() || !mn.value.trim()) return;
      startOwn(hn.value.trim(), mn.value.trim()).then(() => ctx.refresh(), () => { out.hidden = false; out.textContent = tr('This browser did not let the page keep a house (private window, or storage is off). The demo house still works.', 'Este navegador no dejó que la página guarde una casa (ventana privada, o almacenamiento apagado). La casa de demostración sigue funcionando.'); });
    } }, hn, mn, h('button', { class: 'btn btn-main', type: 'submit' }, tr('Start my own house', 'Empezar mi casa')), out);
  };
  // Two other ways into a house: somebody's invitation, or a backup of one you already had.
  const comeIn = (): HTMLElement => {
    const link = h('input', { class: 'field', type: 'text', required: true, placeholder: tr('Paste the invitation link', 'Pega el enlace de invitación'), 'aria-label': tr('Invitation link', 'Enlace de invitación') });
    return h('div', { class: 'come-in' },
      h('details', { class: 'file-way' }, h('summary', null, tr('I was invited to a house', 'Me invitaron a una casa')),
        h('p', null, tr('Open the link you were sent, or scan its QR code with the camera of this phone. A link can also be pasted here.', 'Abre el enlace que te enviaron, o escanea su código QR con la cámara de este celular. También puedes pegar el enlace aquí.')),
        h('form', { class: 'row-form', onsubmit: (e: Event) => { e.preventDefault(); if (!link.value.trim()) return; setPendingJoin(link.value.trim()); ctx.go('circle'); } }, link, h('button', { class: 'btn', type: 'submit' }, tr('Continue', 'Continuar')))),
      h('details', { class: 'file-way' }, h('summary', null, tr('I have a backup file', 'Tengo un archivo de respaldo')), restoreForm()));
  };
  if (app.demo) {
    el.append(h('h1', null, tr('My house', 'Mi casa')),
      h('p', { class: 'lede' }, tr('You are in the demo house. Your own house takes about fifteen minutes to set up, and it stays on this device.', 'Estás en la casa de demostración. Preparar tu propia casa toma unos quince minutos, y se queda en este dispositivo.')),
      h('ol', { class: 'steps-preview' },
        h('li', null, tr('Print the wall marks and stick two or more in every room.', 'Imprime las marcas de pared y pega dos o más en cada cuarto.')),
        h('li', null, tr('Walk through the house with the phone, so it learns where the marks are.', 'Recorre la casa con el celular para que aprenda dónde están las marcas.')),
        h('li', null, tr('Draw the rooms, or load a scan file.', 'Dibuja los cuartos, o carga un archivo de escaneo.')),
        h('li', null, tr('Register your things and stick a label on each.', 'Registra tus cosas y pega una etiqueta en cada una.'))),
      start(), comeIn());
    return { el, stage: !ctx.phone, leave };
  }

  const book = app.book; const house = book.house;
  const save = (rebuild = false): void => { saveOwn(); changed(); if (rebuild) ctx.view.setBook(app.book, me().id); };
  const section = (n: number, title: string, done: boolean, ...kids: (Node | null)[]): HTMLElement =>
    h('section', { class: `step${done ? ' is-done' : ''}` }, h('h2', null, h('span', { class: 'step-n', 'aria-hidden': 'true' }, String(n)), title,
      done ? h('span', { class: 'step-done' }, tr(' done', ' listo')) : null), ...kids);

  // ---------- names ----------
  const myName = h('input', { class: 'field', type: 'text', value: me().name, placeholder: tr('Your name', 'Tu nombre'), 'aria-label': tr('Your name', 'Tu nombre'),
    onchange: () => { me().name = myName.value.trim(); save(); } });

  // ---------- 1 marks ----------
  const sheet = async (items: PrintItem[], title: string): Promise<void> => {
    const root = await buildSheet(items, title);
    root.prepend(h('div', { class: 'print-tools' },
      h('button', { class: 'btn btn-main', type: 'button', onclick: () => window.print() }, tr('Print at 100 %', 'Imprimir al 100 %')),
      h('button', { class: 'btn', type: 'button', onclick: () => { document.body.classList.remove('show-sheet'); root.remove(); } }, tr('Close', 'Cerrar'))));
    document.body.classList.add('show-sheet');
    (root.querySelector('button') as HTMLButtonElement | null)?.focus();
  };
  const size = h('select', { class: 'as-select', 'aria-label': tr('Size of new marks', 'Tamaño de las marcas nuevas') },
    [0.12, 0.16, 0.2].map(v => h('option', { value: String(v), selected: v === 0.16 }, cm(v))));
  const addMarks = (n: number): void => {
    for (let i = 0; i < n; i++) {
      let k = house.anchors.length + 1; while (house.anchors.some(a => a.id === `m${k}`)) k++;
      house.anchors.push({ id: `m${k}`, name: `M${k}`, size: Number(size.value) });
    }
    save(); ctx.refresh();
  };
  const placed = house.anchors.filter(a => a.pose);
  const marks = section(1, tr('Wall marks', 'Marcas de pared'), house.anchors.length >= 2,
    h('p', null, tr('Marks are how the phone knows where it is. Two or more in each room, and one that can be seen together with a mark of the next room. Bigger marks read from farther away.', 'Las marcas son la forma en que el celular sabe dónde está. Dos o más por cuarto, y una que se vea junto con una marca del cuarto de al lado. Las marcas grandes se leen desde más lejos.')),
    house.anchors.length ? h('ul', { class: 'mark-list' }, house.anchors.map(a => h('li', { class: a.pose ? 'is-placed' : '' }, h('strong', null, a.name), ` ${cm(a.size)}, `,
      a.pose ? tr(`placed, within ${cm(a.error ?? 0.05)}`, `ubicada, con ${cm(a.error ?? 0.05)} de margen`) : tr('not seen yet', 'aún no vista')))) : null,
    h('div', { class: 'row-form' }, size,
      h('button', { class: 'btn', type: 'button', onclick: () => addMarks(house.anchors.length ? 1 : 6) }, house.anchors.length ? tr('Add one mark', 'Agregar una marca') : tr('Make six marks', 'Crear seis marcas')),
      house.anchors.length ? h('button', { class: 'btn btn-main', type: 'button', onclick: () => void sheet(house.anchors.map(a => ({ kind: 'anchor' as const, id: a.id, size: a.size, name: a.name })), tr('Lastseen wall marks', 'Marcas de pared de Lastseen')) }, tr('Open the sheet to print', 'Abrir la hoja para imprimir')) : null));

  // ---------- 2 walk ----------
  const photos: WalkPhoto[] = []; const together = new Set<string>(); const alone = new Set<string>();
  const walkOut = h('p', { class: 'notice', role: 'status', hidden: true });
  const walkBox = h('div', { class: 'ar-box', hidden: true });
  const known = (hits: CodeHit[]): CodeHit[] => hits.filter(x => x.kind === 'anchor' && house.anchors.some(a => a.id === x.id));
  const take = (photo: WalkPhoto): void => {
    const ids = known(photo.hits).map(x => x.id);
    if (ids.length >= 2) { for (const id of ids) together.add(id); if (photos.length < 160) photos.push(photo); }
    else if (ids[0]) alone.add(ids[0]);
  };
  const missing = (): string[] => house.anchors.filter(a => !together.has(a.id)).map(a => a.name);
  const finishWalk = async (): Promise<void> => {
    ar?.stop(); ar = undefined; walkBox.hidden = true; walkBox.replaceChildren(); walkOut.hidden = false;
    const see = await loadSee();
    if (!see) { walkOut.textContent = tr('This copy of the app cannot read marks, so the walk cannot be worked out.', 'Esta copia de la app no puede leer marcas, así que no se puede calcular el recorrido.'); return; }
    if (photos.length === 0) { walkOut.textContent = tr('No picture showed two marks together. Nothing was changed. Stand back so that two marks fit in one picture.', 'Ninguna imagen mostró dos marcas juntas. No se cambió nada. Aléjate para que dos marcas quepan en una imagen.'); return; }
    try {
      const map = see.solveAnchors(photos, house.anchors);
      // The walk measured this camera's lens from the marks: later pictures of the same size use it instead of a guess.
      if (map.lenses?.length) keepLenses(map.lenses);
      for (const solved of map.anchors) { const a = house.anchors.find(x => x.id === solved.id); if (a && solved.pose) { a.pose = solved.pose; a.error = solved.error; } }
      const names = (ids: string[]): string => ids.map(id => house.anchors.find(a => a.id === id)?.name ?? id).join(', ');
      walkOut.textContent = [map.message,
        map.notConnected.length ? tr(`Not connected yet: ${names(map.notConnected)}. Take a picture of each together with a placed mark.`, `Aún sin conectar: ${names(map.notConnected)}. Toma una foto de cada una junto con una marca ya ubicada.`) : '',
        map.floor === 'guessed-from-camera-height' ? tr('Floor height was guessed from how high a phone is held. Put one mark flat on the floor for a true floor.', 'La altura del piso se supuso por la altura a la que se sostiene el celular. Pon una marca plana en el piso para tener el piso real.') : ''].filter(Boolean).join(' ');
      announce(walkOut.textContent ?? '');
      save(true); ctx.view.overview(true);
    } catch { walkOut.textContent = tr('The walk could not be worked out from these pictures. Nothing was changed.', 'No se pudo calcular el recorrido con estas imágenes. No se cambió nada.'); }
  };
  const startWalk = async (): Promise<void> => {
    if (ar) return;
    const see = await loadSee(); let lastSize: [number, number] = [0, 0];
    ar = await startAr({
      target: () => undefined, anchors: [],
      onFrame: picture => { lastSize = [picture.width, picture.height]; },
      hint: (q, hits) => {
        if (q.light < 45) return tr('Too dark to read marks. Turn on a light.', 'Muy oscuro para leer marcas. Prende una luz.');
        if (q.sharp < 4) return tr('The picture is blurred. Move more slowly.', 'La imagen está movida. Muévete más despacio.');
        const ids = known(hits);
        if (see && ids.length) take({ id: newId('w'), lens: lensOf(see, lastSize[0], lastSize[1]), hits });
        const left = missing();
        if (ids.length === 0) return left.length ? tr(`No mark in the picture. Still to see: ${left.join(', ')}.`, `No hay marca en la imagen. Faltan: ${left.join(', ')}.`) : tr('Every mark has been seen with another one. You can finish.', 'Todas las marcas se vieron junto con otra. Ya puedes terminar.');
        if (ids.length === 1) return tr(`Only ${house.anchors.find(a => a.id === ids[0]?.id)?.name} is in the picture. Step back until a second mark fits in too.`, `Solo se ve ${house.anchors.find(a => a.id === ids[0]?.id)?.name}. Aléjate hasta que quepa también una segunda marca.`);
        return left.length ? tr(`Got ${ids.length} marks together. Still to see: ${left.join(', ')}.`, `Van ${ids.length} marcas juntas. Faltan: ${left.join(', ')}.`) : tr('Every mark has been seen with another one. You can finish.', 'Todas las marcas se vieron junto con otra. Ya puedes terminar.');
      },
    });
    walkBox.replaceChildren(ar.el, h('button', { class: 'btn btn-main', type: 'button', onclick: () => void finishWalk() }, tr('Finish the walk', 'Terminar el recorrido')));
    walkBox.hidden = false;
  };
  const walkFiles = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'sr-only', id: 'walk-files', onchange: async () => {
    const see = await loadSee(); const files = [...(walkFiles.files ?? [])]; if (!see || !files.length) { if (!see) void finishWalk(); return; }
    walkOut.hidden = false; let dark = 0;
    for (const [i, f] of files.entries()) {
      walkOut.textContent = tr(`Reading picture ${i + 1} of ${files.length}…`, `Leyendo foto ${i + 1} de ${files.length}…`);
      try {
        const { picture, bytes } = await pictureFromFile(f);
        const hits = see.readCodes(picture, { known: knownCodes(house, book.things) });
        if (known(hits).length === 0) dark++;
        take({ id: newId('w'), lens: lensOf(see, picture.width, picture.height, bytes), hits });
      } catch { dark++; }
    }
    await finishWalk();
    if (dark) walkOut.textContent += ' ' + tr(`${dark} of ${files.length} pictures showed no mark of this house.`, `${dark} de ${files.length} fotos no mostraron ninguna marca de esta casa.`);
  } });
  const walk = section(2, tr('Walk with the phone', 'Recorre con el celular'), placed.length >= 2 && placed.length === house.anchors.length,
    h('p', null, tr('Stick the marks up, then walk slowly through every room with the camera open. The phone tells you what it still needs: more light, a steadier hand, or a mark it has not seen next to another.', 'Pega las marcas y recorre despacio cada cuarto con la cámara abierta. El celular te dice qué le falta: más luz, un pulso más firme, o una marca que no ha visto junto a otra.')),
    house.anchors.length < 2 ? h('p', { class: 'hint' }, tr('Make the marks first.', 'Primero crea las marcas.')) : h('div', { class: 'row-form' },
      h('button', { class: 'btn btn-main', type: 'button', onclick: () => void startWalk() }, tr('Start the walk', 'Empezar el recorrido')),
      walkFiles, h('label', { class: 'btn', for: 'walk-files', tabIndex: 0, role: 'button', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); walkFiles.click(); } } }, tr('Use photos instead', 'Usar fotos'))),
    walkBox, walkOut);

  // ---------- 3 rooms ----------
  let corners: [number, number][] = [];
  const drawBox = h('div', { class: 'plan-box draw-box' });
  const roomName = h('input', { class: 'field', type: 'text', placeholder: tr('Name of the room', 'Nombre del cuarto'), 'aria-label': tr('Name of the room', 'Nombre del cuarto') });
  const addRoom = (floor: [number, number][]): void => {
    const name = roomName.value.trim() || tr(`Room ${house.rooms.length + 1}`, `Cuarto ${house.rooms.length + 1}`);
    house.rooms.push({ id: newId('r'), name, floor, level: 0, height: 2.5 });
    corners = []; save(true); ctx.refresh();
  };
  const draw = (): void => {
    const b = bounds(book); let x0 = Math.min(b.x0, 0) - 1, z0 = Math.min(b.z0, 0) - 1, x1 = Math.max(b.x1, 6) + 1, z1 = Math.max(b.z1, 5) + 1;
    for (const a of placed) { const p = a.pose?.pos; if (p) { x0 = Math.min(x0, p[0] - 1); x1 = Math.max(x1, p[0] + 1); z0 = Math.min(z0, p[2] - 1); z1 = Math.max(z1, p[2] + 1); } }
    x0 = Math.floor(x0); z0 = Math.floor(z0); x1 = Math.ceil(x1); z1 = Math.ceil(z1);
    const svg = s('svg', { viewBox: `${x0} ${z0} ${x1 - x0} ${z1 - z0}`, class: 'plan draw-plan', role: 'img', 'aria-label': tr('Drawing board, one square is one metre. Tap to set the corners of a room.', 'Tablero de dibujo, un cuadro es un metro. Toca para poner las esquinas de un cuarto.') }) as SVGSVGElement;
    for (let x = x0; x <= x1; x++) svg.append(s('line', { x1: x, y1: z0, x2: x, y2: z1, class: 'draw-grid' }));
    for (let z = z0; z <= z1; z++) svg.append(s('line', { x1: x0, y1: z, x2: x1, y2: z, class: 'draw-grid' }));
    house.rooms.forEach((r, i) => svg.append(s('polygon', { points: r.floor.map(p => p.join(',')).join(' '), fill: PIGMENTS[i % PIGMENTS.length], class: 'plan-room' })));
    for (const a of placed) if (a.pose) {
      svg.append(s('rect', { x: a.pose.pos[0] - 0.09, y: a.pose.pos[2] - 0.09, width: 0.18, height: 0.18, class: 'draw-mark' }));
      const t = s('text', { x: a.pose.pos[0] + 0.15, y: a.pose.pos[2] + 0.08, class: 'draw-mark-name' }); t.textContent = a.name; svg.append(t);
    }
    if (corners.length) {
      svg.append(s('polyline', { points: corners.map(p => p.join(',')).join(' '), class: 'draw-line' }));
      for (const p of corners) svg.append(s('circle', { cx: p[0], cy: p[1], r: 0.09, class: 'draw-corner' }));
    }
    svg.addEventListener('click', e => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const m = svg.getScreenCTM(); if (!m) return;
      const q = pt.matrixTransform(m.inverse()); const snap = (v: number): number => Math.round(v * 4) / 4;
      const p: [number, number] = [snap(q.x), snap(q.y)]; const first = corners[0];
      if (first && corners.length >= 3 && Math.hypot(first[0] - p[0], first[1] - p[1]) < 0.3) { addRoom(corners); return; }
      corners.push(p); draw(); drawTools();
    });
    drawBox.replaceChildren(svg);
  };
  const tools = h('div', { class: 'row-form' });
  const drawTools = (): void => {
    tools.replaceChildren(roomName,
      h('button', { class: 'btn', type: 'button', disabled: corners.length === 0, onclick: () => { corners.pop(); draw(); drawTools(); } }, tr('Undo corner', 'Quitar esquina')),
      h('button', { class: 'btn btn-main', type: 'button', disabled: corners.length < 3, onclick: () => addRoom(corners) }, tr('Close the room', 'Cerrar el cuarto')));
  };
  const w = h('input', { class: 'field field-n', type: 'number', min: '1', max: '30', step: '0.25', value: '4', 'aria-label': tr('Width in metres', 'Ancho en metros') });
  const d = h('input', { class: 'field field-n', type: 'number', min: '1', max: '30', step: '0.25', value: '3', 'aria-label': tr('Depth in metres', 'Fondo en metros') });
  const rect = h('form', { class: 'row-form', onsubmit: (e: Event) => {
    e.preventDefault(); const ww = Number(w.value), dd = Number(d.value); if (!(ww >= 1 && dd >= 1)) return;
    const x = house.rooms.length ? bounds(book).x1 : 0; const z = house.rooms.length ? bounds(book).z0 : 0;
    addRoom([[x, z], [x + ww, z], [x + ww, z + dd], [x, z + dd]]);
  } }, h('span', null, tr('Or by numbers: ', 'O con números: ')), w, ' × ', d, ' m ', h('button', { class: 'btn', type: 'submit' }, tr('Add beside the last room', 'Agregar junto al último cuarto')));
  const area = (r: Room): number => Math.abs(r.floor.reduce((sum, p, i) => { const q = r.floor[(i + 1) % r.floor.length] as [number, number]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const rooms = section(3, tr('Rooms', 'Cuartos'), house.rooms.length > 0,
    h('p', null, tr('Tap the corners of each room on the board, one square to the metre; tap the first corner again to close it. Marks the phone has placed are shown, so the rooms land where the marks are.', 'Toca las esquinas de cada cuarto en el tablero, un cuadro por metro; toca otra vez la primera esquina para cerrarlo. Se muestran las marcas que el celular ya ubicó, para que los cuartos queden donde están las marcas.')),
    drawBox, tools, rect,
    house.rooms.length ? h('ul', { class: 'mark-list' }, house.rooms.map(r => h('li', null, h('strong', null, r.name), ` ${area(r).toFixed(1)} m² `,
      h('button', { class: 'link', type: 'button', onclick: () => { house.rooms = house.rooms.filter(x => x !== r); save(true); ctx.refresh(); } }, tr('Remove', 'Quitar'))))) : null);
  draw(); drawTools();

  // ---------- 4 scan file ----------
  const scanOut = h('p', { class: 'notice', role: 'status', hidden: true });
  const fitBox = h('div', { class: 'row-form', hidden: true });
  const sayScan = (text: string): void => { scanOut.hidden = false; scanOut.textContent = text; };
  // What is on stage now: the points, how they are fitted, and (for a file just chosen) its bytes, not kept yet.
  let onStage: { pts: Points; fit: Fit; kind: 'glb' | 'ply' | 'obj'; fresh?: Uint8Array } | undefined;
  const fitTools = (): void => {
    const st = onStage; if (!st) { fitBox.hidden = true; return; }
    const num = (label: string, value: number, step: string, apply: (v: number) => void): HTMLElement => {
      const i = h('input', { class: 'field field-n', type: 'number', step, value: String(value), 'aria-label': label, oninput: () => { const v = Number(i.value); if (Number.isFinite(v)) { apply(v); place(st.pts, st.fit); ctx.view.invalidate(); } } });
      return h('label', null, label, ' ', i);
    };
    const keep = h('button', { class: 'btn btn-main', type: 'button', onclick: () => {
      keep.disabled = true; sayScan(tr('Keeping the scan with the house…', 'Guardando el escaneo con la casa…'));
      const size = st.fresh ? ` (${(st.fresh.byteLength / 1e6).toFixed(1)} MB)` : '';
      keepScan(st.fresh, st.kind, poseOf(st.fit), st.fit.scale).then(() => {
        st.fresh = undefined; keep.disabled = false; changed();
        sayScan(tr(`Kept with the house${size}. It is here again next time, and it goes to the people of your circle with everything else.`, `Guardado con la casa${size}. Estará aquí la próxima vez, y les llega a las personas de tu círculo junto con todo lo demás.`));
      }, () => { keep.disabled = false; sayScan(tr('The scan could not be kept: this device has no room for a file of that size. It stays on screen for this visit.', 'No se pudo guardar el escaneo: este dispositivo no tiene espacio para un archivo de ese tamaño. Se queda en pantalla durante esta visita.')); });
    } }, tr('Keep it with the house', 'Guardarlo con la casa'));
    fill(fitBox,
      num(tr('Size ×', 'Tamaño ×'), st.fit.scale, '0.01', v => { if (v > 0) st.fit.scale = v; }),
      num(tr('Turn °', 'Giro °'), st.fit.turn, '1', v => { st.fit.turn = v; }),
      num(tr('Move x m', 'Mover x m'), st.fit.x, '0.05', v => { st.fit.x = v; }),
      num(tr('Move z m', 'Mover z m'), st.fit.z, '0.05', v => { st.fit.z = v; }),
      keep,
      house.scan.mesh ? h('button', { class: 'link', type: 'button', onclick: () => { void dropScan().then(() => { onStage = undefined; ctx.view.setScan(undefined); changed(); fitTools(); sayScan(tr('The scan was taken out of the house. The file on your disk is untouched.', 'El escaneo se quitó de la casa. El archivo en tu disco no se tocó.')); }); } }, tr('Take the scan out', 'Quitar el escaneo')) : null);
    fitBox.hidden = false;
  };
  if (house.scan.mesh) void showStoredScan(ctx.view).then(kept => { if (kept && !onStage && house.scan.mesh) { onStage = { ...kept, kind: house.scan.mesh.kind }; fitTools(); } });
  const scanFile = h('input', { type: 'file', accept: '.glb,.ply,.obj', class: 'sr-only', id: 'scan-file', onchange: async () => {
    const f = scanFile.files?.[0]; if (!f) return;
    const kind = f.name.toLowerCase().endsWith('.ply') ? 'ply' : f.name.toLowerCase().endsWith('.obj') ? 'obj' : f.name.toLowerCase().endsWith('.glb') ? 'glb' : undefined;
    const see = await loadSee();
    if (!kind) { sayScan(tr('Only GLB, PLY and OBJ files can be read.', 'Solo se pueden leer archivos GLB, PLY y OBJ.')); return; }
    if (!see) { sayScan(tr('This copy of the app cannot read scan files.', 'Esta copia de la app no puede leer archivos de escaneo.')); return; }
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const cloud = see.loadScan(bytes, kind, 250000);
      const pts = pointsOf(cloud); onStage = { pts, fit: { scale: 1, turn: 0, x: 0, z: 0 }, kind, fresh: bytes };
      showFresh(ctx.view, pts); fitTools();
      sayScan(tr(`${cloud.count.toLocaleString('en')} points shown as they are in the file. Line them up with the rooms by hand below, then keep the scan with the house.`, `${cloud.count.toLocaleString('es')} puntos mostrados tal como vienen en el archivo. Alinéalos a mano con los cuartos aquí abajo y luego guarda el escaneo con la casa.`));
    } catch { sayScan(tr('That file could not be read as a scan.', 'Ese archivo no se pudo leer como escaneo.')); }
  } });
  const scan = section(4, tr('A scan file, if you have one', 'Un archivo de escaneo, si tienes'), !!house.scan.mesh,
    h('p', null, tr('A scan from a phone with a depth sensor or from another app (GLB, PLY or OBJ) makes the model look like your home. It is optional: marks and drawn rooms are enough to find things.', 'Un escaneo hecho con un celular con sensor de profundidad o con otra app (GLB, PLY u OBJ) hace que la maqueta se parezca a tu casa. Es opcional: con marcas y cuartos dibujados basta para encontrar cosas.')),
    scanFile, h('label', { class: 'btn', for: 'scan-file', tabIndex: 0, role: 'button', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); scanFile.click(); } } }, house.scan.mesh ? tr('Choose another scan file', 'Elegir otro archivo de escaneo') : tr('Choose a scan file', 'Elegir un archivo de escaneo')),
    scanOut, fitBox);

  // ---------- 5 things ----------
  const tName = h('input', { class: 'field', type: 'text', placeholder: tr('Keys', 'Llaves'), 'aria-label': tr('Name of the thing', 'Nombre de la cosa') });
  const tOther = h('input', { class: 'field', type: 'text', placeholder: tr('Also called (commas)', 'También se le dice (comas)'), 'aria-label': tr('Other names, separated by commas', 'Otros nombres, separados por comas') });
  const tSize = h('select', { class: 'as-select', 'aria-label': tr('Label size', 'Tamaño de la etiqueta') }, [0.03, 0.05, 0.08].map(v => h('option', { value: String(v), selected: v === 0.05 }, tr(`label ${cm(v)}`, `etiqueta ${cm(v)}`))));
  const live = book.things.filter(t => !t.retired);
  const things = section(5, tr('Things and their labels', 'Cosas y sus etiquetas'), live.length > 0,
    h('p', null, tr('Give a name to each thing that tends to get lost and stick its label on it. A picture that shows a label and a wall mark together gives an exact place.', 'Ponle nombre a cada cosa que suele perderse y pégale su etiqueta. Una foto donde salgan una etiqueta y una marca de pared da un lugar exacto.')),
    h('form', { class: 'row-form', onsubmit: (e: Event) => {
      e.preventDefault(); const name = tName.value.trim(); if (!name) { tName.focus(); return; }
      const t: Thing = { id: newId('t'), name, otherNames: tOther.value.split(',').map(x => x.trim()).filter(Boolean), ownerId: me().id, labelSize: Number(tSize.value), colour: THING_COLOURS[book.things.length % THING_COLOURS.length] };
      book.things.push(t); save(); ctx.refresh();
    } }, tName, tOther, tSize, h('button', { class: 'btn btn-main', type: 'submit' }, tr('Add', 'Agregar'))),
    live.length ? h('ul', { class: 'mark-list' }, live.map(t => h('li', null, h('span', { class: 'thing-dot', style: { background: t.colour ?? '#888' }, 'aria-hidden': 'true' }), h('strong', null, t.name),
      t.otherNames.length ? ` (${t.otherNames.join(', ')})` : '', ` ${cm(t.labelSize ?? 0.05)} `,
      h('button', { class: 'link', type: 'button', onclick: () => { t.retired = true; save(); ctx.refresh(); } }, tr('Retire', 'Dar de baja'))))) : null,
    live.length ? h('button', { class: 'btn btn-main', type: 'button', onclick: () => void sheet(live.map(t => ({ kind: 'thing' as const, id: t.id, size: t.labelSize ?? 0.05, name: t.name })), tr('Lastseen labels', 'Etiquetas de Lastseen')) }, tr('Open the labels to print', 'Abrir las etiquetas para imprimir')) : null);

  el.append(h('h1', null, house.name || tr('My house', 'Mi casa')),
    h('p', { class: 'lede' }, tr('Done once. Everything here stays on this device.', 'Se hace una vez. Todo lo de aquí se queda en este dispositivo.')),
    h('div', { class: 'row-form' }, h('label', null, tr('Your name in the record ', 'Tu nombre en el registro '), myName)),
    marks, walk, rooms, scan, things);
  return { el, stage: !ctx.phone, leave };
}
