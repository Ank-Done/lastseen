// "Show in 3D": one evidence photo of the own house stands in the model as a relief, at the place it was taken.
// A depth model works it out on this device. Its files (42 MB) are fetched only after the person presses the button:
// nothing here runs, and nothing of it is requested, before that. The marks in the photo give the camera's place and
// the unit of the depth, so a photo without a wall mark cannot be placed and says so.
import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';
import { h } from './dom';
import { tr } from './i18n';
import type { Pose, Room, Vec3 } from '../model';
import { floorOf } from '../see/place';
import { pictureBlob } from './own';
import { knownCodes, lensOf, loadSee, pictureFromFile } from './ports';
import type { Cloud, CodeHit, Picture, See } from './ports';
import { roomOf } from './words';
import type { HouseView } from './view3d';
import type { Book } from './world';

const MEGABYTES = 42;
const FILES = ['depth-anything-v2-small-q8.onnx', 'ort-wasm-simd-threaded.wasm'] as const;
/** The folder of the depth files, relative to the page, so that it also holds under a sub-path. */
const base = (): string => new URL('see/depth/', document.baseURI).href;

interface Lens { fx: number; fy: number; cx: number; cy: number; width: number; height: number }
interface DepthMap { width: number; height: number; data: Float32Array; kind: 'inverse' | 'metric' }
interface ScaledDepth { width: number; height: number; z: Float32Array; doubt: number; from: string }
interface DepthSession { kind: DepthMap['kind']; size?: number; run(input: Float32Array, width: number, height: number): Promise<{ data: Float32Array | ArrayLike<number>; width: number; height: number }> }
/** The depth calls of src/see (see its README). */
interface SeeDepth {
  ortDepthSession(ort: unknown, model: Uint8Array): Promise<DepthSession>;
  runDepthModel(picture: Picture, session: DepthSession): Promise<DepthMap>;
  scaleDepth(depth: DepthMap, hits: CodeHit[], lens: Lens, sizes: Record<string, number>): ScaledDepth | null;
  depthToCloud(picture: Picture, depth: ScaledDepth, lens: Lens, pose: Pose, step?: number): Cloud;
}
const hasDepth = (see: See): see is See & SeeDepth => (['ortDepthSession', 'runDepthModel', 'scaleDepth', 'depthToCloud'] as const).every(k => typeof (see as unknown as Record<string, unknown>)[k] === 'function');

/** Why it ended without a relief; each has one plain sentence. */
type Stop = 'cancelled' | 'network' | 'memory' | 'no-mark' | 'no-unit' | 'no-picture' | 'no-eyes' | 'failed';
class Stopped extends Error { constructor(readonly why: Stop) { super(why); } }

const sentence = (why: Stop): string => {
  switch (why) {
    case 'cancelled': return tr('Stopped. Nothing was changed.', 'Detenido. No se cambió nada.');
    case 'network': return tr('The download broke off, so there is no 3D view yet. Nothing was changed. Try again on a steadier connection.', 'La descarga se interrumpió, así que todavía no hay vista en 3D. No se cambió nada. Inténtalo de nuevo con una conexión más estable.');
    case 'memory': return tr('This device has too little free memory for it: it needs about half a gigabyte. The picture itself is still here.', 'Este dispositivo no tiene suficiente memoria libre: se necesita cerca de medio gigabyte. La foto sigue aquí.');
    case 'no-mark': return tr('This picture shows no wall mark of this house, so where it was taken is not known and it cannot stand in the model.', 'En esta foto no se ve ninguna marca de pared de esta casa, así que no se sabe desde dónde se tomó y no puede colocarse en el modelo.');
    case 'no-unit': return tr('The marks in this picture are too small to measure distances from, so it cannot stand in the model at its true size.', 'Las marcas de esta foto son demasiado pequeñas para medir distancias, así que no puede colocarse en el modelo a su tamaño real.');
    case 'no-picture': return tr('The picture is not on this device.', 'La foto no está en este dispositivo.');
    case 'no-eyes': return tr('This version of the page cannot do it.', 'Esta versión de la página no puede hacerlo.');
    default: return tr('That did not work on this device. The picture itself is still here.', 'No funcionó en este dispositivo. La foto sigue aquí.');
  }
};

const lowMemory = (): boolean => { const gb = (navigator as { deviceMemory?: number }).deviceMemory; return typeof gb === 'number' && gb < 2; };
const outOfMemory = (e: unknown): boolean => e instanceof RangeError || /memory|alloc|oom/i.test(String((e as { message?: unknown })?.message ?? e));

let session: DepthSession | undefined;
/** True once the model is in memory: the next relief needs no download. */
export const depthReady = (): boolean => !!session;

/** Fetches the two files with a count of what arrived, and can be stopped at any byte. */
async function download(signal: AbortSignal, onBytes: (got: number, of: number) => void): Promise<Uint8Array[]> {
  let got = 0; let of = MEGABYTES * 1e6; const out: Uint8Array[] = [];
  const known: number[] = [];
  for (const name of FILES) {
    let res: Response;
    try { res = await fetch(base() + name, { signal }); } catch { throw new Stopped(signal.aborted ? 'cancelled' : 'network'); }
    if (!res.ok || !res.body) throw new Stopped('network');
    const len = Number(res.headers.get('content-length')); if (len > 0) known.push(len);
    if (known.length === FILES.length) of = known.reduce((a, b) => a + b, 0);
    const reader = res.body.getReader(); const parts: Uint8Array[] = []; let size = 0;
    for (;;) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try { step = await reader.read(); } catch { throw new Stopped(signal.aborted ? 'cancelled' : 'network'); }
      if (step.done) break;
      parts.push(step.value); size += step.value.length; got += step.value.length; onBytes(got, Math.max(of, got));
    }
    let whole: Uint8Array;
    try { whole = new Uint8Array(size); } catch { throw new Stopped('memory'); }
    let at = 0; for (const p of parts) { whole.set(p, at); at += p.length; }
    out.push(whole);
  }
  return out;
}

async function open(see: SeeDepth, signal: AbortSignal, onBytes: (got: number, of: number) => void): Promise<DepthSession> {
  if (session) return session;
  const [model, wasm] = await download(signal, onBytes) as [Uint8Array, Uint8Array];
  try {
    const ort = await import('onnxruntime-web/wasm') as unknown as { env: { wasm: { wasmPaths?: string; wasmBinary?: Uint8Array; numThreads?: number } } };
    // One thread, so that the site needs no special headers. The wasm is handed over, so it is not fetched twice.
    ort.env.wasm.wasmPaths = base(); ort.env.wasm.wasmBinary = wasm; ort.env.wasm.numThreads = 1;
    if (signal.aborted) throw new Stopped('cancelled');
    session = await see.ortDepthSession(ort, model);
    return session;
  } catch (e) { if (e instanceof Stopped) throw e; console.warn('the depth model did not start', e); throw new Stopped(outOfMemory(e) ? 'memory' : 'failed'); }
}

export interface ReliefSource { id: string; blob: () => Promise<Blob | undefined>; pose?: Pose; lens?: Lens }

// ---------- from a depth map without a unit to distances in the room ----------

const qrot = (q: [number, number, number, number], v: Vec3): Vec3 => {
  const [x, y, z, w] = q; const [a, b, c] = v;
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + (y * tz - z * ty), b + w * ty + (z * tx - x * tz), c + w * tz + (x * ty - y * tx)];
};

/**
 * How far the room's own shell (floor, ceiling, walls as drawn) is along a view ray, as depth in front of the camera.
 * `dir` has -1 along the camera's view, so the ray's parameter is that depth. Undefined when nothing is hit.
 */
function shellDepth(room: Room, from: Vec3, dir: Vec3): number | undefined {
  let best = Infinity;
  const y0 = floorOf(room), y1 = y0 + room.height;
  if (dir[1] < -1e-6) best = Math.min(best, (y0 - from[1]) / dir[1]);
  if (dir[1] > 1e-6) best = Math.min(best, (y1 - from[1]) / dir[1]);
  const f = room.floor;
  for (let i = 0; i < f.length; i++) {
    const a = f[i]!, b = f[(i + 1) % f.length]!;
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const den = dir[0] * ez - dir[2] * ex; if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - from[0]) * ez - (a[1] - from[2]) * ex) / den;
    const u = ((a[0] - from[0]) * dir[2] - (a[1] - from[2]) * dir[0]) / den;
    if (t > 0.05 && u >= -0.002 && u <= 1.002) best = Math.min(best, t);
  }
  return best > 0 && best < 60 ? best : undefined;
}

/** Depth of a flat mark on the ray of a pixel, when the pixel lies on it. */
function markDepth(anchor: { pose: Pose; size: number }, from: Vec3, dir: Vec3): number | undefined {
  const n = qrot(anchor.pose.rot, [0, 0, 1]); const den = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]; if (Math.abs(den) < 1e-6) return undefined;
  const p = anchor.pose.pos; const t = (n[0] * (p[0] - from[0]) + n[1] * (p[1] - from[1]) + n[2] * (p[2] - from[2])) / den; if (!(t > 0.05)) return undefined;
  const hit: Vec3 = [from[0] + dir[0] * t - p[0], from[1] + dir[1] * t - p[1], from[2] + dir[2] * t - p[2]];
  const inv: [number, number, number, number] = [-anchor.pose.rot[0], -anchor.pose.rot[1], -anchor.pose.rot[2], anchor.pose.rot[3]];
  const local = qrot(inv, hit); const h = anchor.size / 2;
  return Math.abs(local[0]) <= h && Math.abs(local[1]) <= h ? t : undefined;
}

/** What was made of one picture: the model's map, the depths in metres, and how the unit was found. */
export interface Relief {
  width: number; height: number;
  /** Depth in front of the camera for every pixel of the map, metres; NaN where the pixel was left out. */
  z: Float32Array;
  /** The same from the mark alone, as it was before the room was used (for the check); undefined when no mark gave a unit. */
  zMarkOnly?: Float32Array;
  pose: Pose; lens: Lens; picture: Picture;
  /** 'room': tied to the walls, floor and ceiling of the room as drawn. 'mark': only a mark gave the size. */
  tiedTo: 'room' | 'mark';
  /** Share of the picture's pixels that agreed with the room's shell (0..1). */
  agree: number;
  /** Share left out because it lay beyond the room as drawn. */
  beyond: number;
  room?: Room;
}

const MARGIN = 0.25;

/**
 * The model gives 1/depth up to a factor and a shift. Both are found from what is known in the picture: every pixel's
 * ray ends at the latest on the room's shell, and many pixels show that shell itself; the pixels of a wall mark lie on
 * its plane exactly. Things standing in the room are nearer than the shell and are left to the model. The line through
 * the most pixels wins (tried on pairs), then it is fitted on those pixels.
 */
function tie(depth: DepthMap, shell: Float32Array, marks: Float32Array): { a: number; b: number; agree: number } | undefined {
  const n = depth.width * depth.height; const idx: number[] = [], heavy: number[] = [];
  const stride = Math.max(1, Math.floor(Math.sqrt(n / 6000)));
  for (let y = stride >> 1; y < depth.height; y += stride) for (let x = stride >> 1; x < depth.width; x += stride) { const i = y * depth.width + x; if (shell[i]! > 0 && Number.isFinite(depth.data[i]!)) idx.push(i); }
  for (let i = 0; i < n; i += 3) if (marks[i]! > 0) heavy.push(i);
  if (idx.length < 200) return undefined;
  const target = (i: number): number => 1 / (marks[i]! > 0 ? marks[i]! : shell[i]!);
  const all = [...idx, ...heavy]; const weight = heavy.length ? Math.max(1, (idx.length * 0.15) / heavy.length) : 0;
  const score = (a: number, b: number): number => {
    let sc = 0;
    for (const i of idx) { const q = target(i); if (Math.abs(a * depth.data[i]! + b - q) < 0.04 * q) sc++; }
    for (const i of heavy) { const q = target(i); if (Math.abs(a * depth.data[i]! + b - q) < 0.04 * q) sc += weight; }
    return sc;
  };
  let seed = 12345; const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let best: { a: number; b: number; sc: number } | undefined;
  for (let k = 0; k < 600; k++) {
    const i = all[Math.floor(rnd() * all.length)]!, j = all[Math.floor(rnd() * all.length)]!;
    const di = depth.data[i]!, dj = depth.data[j]!; if (Math.abs(di - dj) < 1e-6) continue;
    const a = (target(i) - target(j)) / (di - dj); if (!(a > 0)) continue;
    const b = target(i) - a * di; const sc = score(a, b);
    if (!best || sc > best.sc) best = { a, b, sc };
  }
  if (!best) return undefined;
  // Least squares on the pixels that agree, twice.
  let { a, b } = best;
  for (let round = 0; round < 2; round++) {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    const take = (i: number, w: number): void => { const q = target(i), d = depth.data[i]!; if (Math.abs(a * d + b - q) >= 0.04 * q) return; const ww = w / (q * q); sw += ww; sx += ww * d; sy += ww * q; sxx += ww * d * d; sxy += ww * d * q; };
    for (const i of idx) take(i, 1); for (const i of heavy) take(i, weight);
    const den = sw * sxx - sx * sx; if (Math.abs(den) < 1e-12) break;
    const a2 = (sw * sxy - sx * sy) / den; if (!(a2 > 0)) break; a = a2; b = (sy - a * sx) / sw;
  }
  let ok = 0; for (const i of idx) { const q = target(i); if (Math.abs(a * depth.data[i]! + b - q) < 0.04 * q) ok++; }
  return { a, b, agree: ok / idx.length };
}

/** Works one picture out into depths in metres, tied to the room where the camera stood. */
export async function buildRelief(book: Book, src: ReliefSource, signal: AbortSignal, on: { bytes: (got: number, of: number) => void; phase: (p: 'reading' | 'depth') => void }): Promise<Relief> {
  if (lowMemory()) throw new Stopped('memory');
  const see = await loadSee(); if (!see || !hasDepth(see)) throw new Stopped('no-eyes');
  const blob = await src.blob(); if (!blob) throw new Stopped('no-picture');
  on.phase('reading');
  const { picture, bytes } = await pictureFromFile(blob, 1280);
  const hits = see.readCodes(picture, { known: knownCodes(book.house, book.things) });
  const lens = src.lens ?? lensOf(see, picture.width, picture.height, bytes).lens as Lens;
  let pose = src.pose;
  if (!pose) { const fix = hits.some(x => x.kind === 'anchor') ? see.poseFromMarks(hits, lens, book.house.anchors) : undefined; if (!fix?.ok) throw new Stopped('no-mark'); pose = fix.pose; }
  const s = await open(see, signal, on.bytes);
  if (signal.aborted) throw new Stopped('cancelled');
  on.phase('depth');
  let depth: DepthMap;
  try { depth = await see.runDepthModel(picture, s); } catch (e) { console.warn('the depth model stopped', e); throw new Stopped(outOfMemory(e) ? 'memory' : 'failed'); }
  if (signal.aborted) throw new Stopped('cancelled');

  const W = depth.width, H = depth.height, n = W * H;
  const sizes: Record<string, number> = {}; for (const a of book.house.anchors) sizes[a.id] = a.size; for (const t of book.things) if (t.labelSize) sizes[t.id] = t.labelSize;
  const fromMark = see.scaleDepth(depth, hits, lens, sizes);
  const zMarkOnly = fromMark ? (fromMark.width === W && fromMark.height === H ? fromMark.z : undefined) : undefined;

  // What is known along every pixel's ray: the room's shell, and the planes of the wall marks in the picture.
  const room = roomOf(book.house.rooms, pose.pos);
  const shell = new Float32Array(n), marks = new Float32Array(n);
  const seen = book.house.anchors.filter(a => a.pose && hits.some(x => x.kind === 'anchor' && x.id === a.id)) as { pose: Pose; size: number }[];
  const kx = lens.width / W, ky = lens.height / H;
  const ray = (x: number, y: number): Vec3 => qrot(pose!.rot, [((x + 0.5) * kx - lens.cx) / lens.fx, -((y + 0.5) * ky - lens.cy) / lens.fy, -1]);
  if (room) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dir = ray(x, y); const i = y * W + x;
    shell[i] = shellDepth(room, pose.pos, dir) ?? 0;
    for (const a of seen) { const t = markDepth(a, pose.pos, dir); if (t) { marks[i] = t; break; } }
  }
  const fit = room ? tie(depth, shell, marks) : undefined;
  const z = new Float32Array(n).fill(NaN); let beyond = 0;
  if (room && fit && fit.agree >= 0.2) {
    for (let i = 0; i < n; i++) {
      const inv = fit.a * depth.data[i]! + fit.b; const far = shell[i]!;
      if (!(far > 0)) continue;
      const d = inv > 1e-4 ? 1 / inv : Infinity;
      // Beyond the room as drawn, by more than a hand: a doorway, a window, or a wrong guess. Left out, and counted.
      if (d > far + MARGIN) { beyond++; continue; }
      z[i] = Math.min(d, far);
    }
    return { width: W, height: H, z, zMarkOnly, pose, lens, picture, tiedTo: 'room', agree: fit.agree, beyond: beyond / n, room };
  }
  if (!zMarkOnly) throw new Stopped('no-unit');
  for (let i = 0; i < n; i++) { const d = zMarkOnly[i]!; if (d > 0 && d < 12) z[i] = d; }
  return { width: W, height: H, z, zMarkOnly, pose, lens, picture, tiedTo: 'mark', agree: fit?.agree ?? 0, beyond: 0, room };
}

/** The place in the house of one pixel of the map at a depth. */
export function reliefPoint(r: Relief, x: number, y: number, depth: number): Vec3 {
  const kx = r.lens.width / r.width, ky = r.lens.height / r.height;
  const v = qrot(r.pose.rot, [((x + 0.5) * kx - r.lens.cx) / r.lens.fx * depth, -((y + 0.5) * ky - r.lens.cy) / r.lens.fy * depth, -depth]);
  return [v[0] + r.pose.pos[0], v[1] + r.pose.pos[1], v[2] + r.pose.pos[2]];
}

/**
 * The picture as a surface: one corner per pixel of the map, the photo laid over it. Where near and far meet (the edge
 * of a chair against the wall behind) the surface is cut, so nothing is stretched between them.
 */
export function reliefMesh(r: Relief): { mesh: Mesh; shown: number; middle: Vec3 } {
  const { width: W, height: H, z } = r;
  const pos = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; const d = z[i]!; const p = Number.isFinite(d) ? reliefPoint(r, x, y, d) : [0, 0, 0];
    pos[i * 3] = p[0]!; pos[i * 3 + 1] = p[1]!; pos[i * 3 + 2] = p[2]!;
    uv[i * 2] = (x + 0.5) / W; uv[i * 2 + 1] = 1 - (y + 0.5) / H;
  }
  const index: number[] = []; let shown = 0;
  const joined = (a: number, b: number, c: number): boolean => {
    const za = z[a]!, zb = z[b]!, zc = z[c]!; if (!(za > 0 && zb > 0 && zc > 0)) return false;
    const lo = Math.min(za, zb, zc), hi = Math.max(za, zb, zc); return hi - lo < 0.05 * lo + 0.02;
  };
  for (let y = 0; y + 1 < H; y++) for (let x = 0; x + 1 < W; x++) {
    const a = y * W + x, b = a + 1, c = a + W, d = c + 1;
    if (joined(a, c, b)) { index.push(a, c, b); shown++; }
    if (joined(b, c, d)) { index.push(b, c, d); shown++; }
  }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(pos, 3)); g.setAttribute('uv', new BufferAttribute(uv, 2)); g.setIndex(index);
  const c = document.createElement('canvas'); c.width = r.picture.width; c.height = r.picture.height;
  c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(r.picture.data), r.picture.width, r.picture.height), 0, 0);
  const tex = new CanvasTexture(c); tex.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(g, new MeshBasicMaterial({ map: tex, side: DoubleSide }));
  // The middle of what is shown, to look at.
  const ds: number[] = []; for (let i = 0; i < z.length; i += 37) if (z[i]! > 0) ds.push(z[i]!);
  ds.sort((p, q) => p - q); const mid = ds[ds.length >> 1] ?? 2;
  return { mesh, shown: shown / (2 * (W - 1) * (H - 1)), middle: reliefPoint(r, W / 2, H / 2, mid) };
}

let shownId: string | undefined;

/** What may be said about how exact a relief is. One place, so that it changes with the measurements. */
const ACCURACY = (): string => tr('A rough picture in 3D: do not measure on it.', 'Una imagen aproximada en 3D: no midas sobre ella.');

/**
 * The button under a picture of the own house. Nothing is fetched until it is pressed; while it works there is a
 * count and a way to stop, and every way it can end is said in one sentence.
 */
export function reliefControl(view: HouseView, book: Book, src: ReliefSource): HTMLElement {
  const box = h('div', { class: 'relief' });
  const idle = (said?: string): void => {
    const here = shownId === src.id;
    const label = here ? tr('Take it out of the model', 'Quitarlo del modelo') : depthReady() ? tr('Show in 3D', 'Mostrar en 3D') : tr(`Show in 3D (${MEGABYTES} MB download)`, `Mostrar en 3D (descarga de ${MEGABYTES} MB)`);
    box.replaceChildren(
      h('button', { class: 'btn', type: 'button', onclick: () => { if (here) { shownId = undefined; view.setRelief(undefined); view.overview(); idle(); } else void run(); } }, label),
      said ? h('p', { class: 'notice', role: 'status' }, said)
        : here ? h('p', { class: 'hint' }, tr('The picture stands in the model where it was taken. Turn the model a little to see its depth.', 'La foto está en el modelo donde se tomó. Gira un poco el modelo para ver su profundidad.'))
          : h('p', { class: 'hint' }, depthReady()
            ? tr('Worked out on this device, in a few seconds. Nothing is sent anywhere.', 'Se calcula en este dispositivo, en unos segundos. No se envía nada.')
            : tr(`The picture stands up in the model as a relief. For that, ${MEGABYTES} MB are fetched from this site once per visit; then it is worked out on this device's processor (no graphics card needed), in a few seconds. Nothing is sent anywhere.`, `La foto se levanta en el modelo como un relieve. Para eso se descargan ${MEGABYTES} MB de este sitio una vez por visita; después se calcula en el procesador de este dispositivo (sin tarjeta gráfica), en unos segundos. No se envía nada.`)));
  };
  async function run(): Promise<void> {
    const stop = new AbortController();
    const line = h('p', { class: 'busy', role: 'status' }, tr('Starting…', 'Empezando…'));
    const slow = h('p', { class: 'notice', hidden: true });
    const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': tr('Download', 'Descarga') });
    box.replaceChildren(line, bar, slow, h('button', { class: 'btn', type: 'button', onclick: () => stop.abort() }, tr('Cancel', 'Cancelar')));
    const t0 = performance.now(); let got = 0; let total = MEGABYTES * 1e6; let last = t0; let loading = false;
    const mb = (n: number): string => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);
    // A slow or stalled line is said in words, with what is left; the person decides whether to wait.
    const watch = setInterval(() => {
      if (!loading) return;
      const now = performance.now(); const secs = (now - t0) / 1000;
      if (now - last > 15000) { slow.hidden = false; slow.textContent = tr(`Nothing has arrived for ${Math.round((now - last) / 1000)} seconds. The connection may be gone: you can wait or cancel, nothing is lost either way.`, `No ha llegado nada en ${Math.round((now - last) / 1000)} segundos. Puede que no haya conexión: puedes esperar o cancelar, no se pierde nada.`); return; }
      const left = got > 0 ? ((total - got) / got) * secs : Infinity;
      if (secs > 8 && left > 60) { slow.hidden = false; const min = Math.max(1, Math.round(left / 60)); slow.textContent = tr(`This connection is slow: about ${min} more ${min === 1 ? 'minute' : 'minutes'} at this speed. You can cancel, nothing is lost.`, `La conexión es lenta: faltan unos ${min} ${min === 1 ? 'minuto' : 'minutos'} a esta velocidad. Puedes cancelar, no se pierde nada.`); } else slow.hidden = true;
    }, 1000);
    try {
      const relief = await buildRelief(book, src, stop.signal, {
        bytes: (g, of) => { loading = true; got = g; total = of; last = performance.now(); bar.hidden = false; bar.value = g / of; line.textContent = tr(`Fetching: ${mb(g)} of ${mb(of)} MB`, `Descargando: ${mb(g)} de ${mb(of)} MB`); },
        phase: p => { loading = false; slow.hidden = true; bar.hidden = true; line.textContent = p === 'reading' ? tr('Reading the marks in the picture…', 'Leyendo las marcas de la foto…') : tr('Working out the depth on this device…', 'Calculando la profundidad en este dispositivo…'); },
      });
      const { mesh, shown, middle } = reliefMesh(relief);
      if (shown < 0.05) throw new Stopped('failed');
      shownId = src.id; view.setRelief(mesh, relief.pose.pos, middle);
      const pct = Math.round(relief.beyond * 100);
      idle([
        tr('In the model now, seen from where the photo was taken.', 'Ya está en el modelo, visto desde donde se tomó la foto.'),
        relief.tiedTo === 'room'
          ? tr('Its size is tied to the walls and floor of the room as you drew it.', 'Su tamaño se ajusta a las paredes y al piso del cuarto tal como lo dibujaste.')
          : tr('The room around it is not drawn, or does not fit the photo, so only the mark gives its size.', 'El cuarto alrededor no está dibujado, o no coincide con la foto, así que solo la marca da su tamaño.'),
        pct >= 15 ? tr(`${pct} % of the photo lay beyond the room as drawn (a doorway, a window, or the room is drawn too small) and was left out.`, `El ${pct} % de la foto quedaba más allá del cuarto dibujado (una puerta, una ventana, o el cuarto está dibujado más chico) y se dejó fuera.`) : '',
        ACCURACY(),
      ].filter(Boolean).join(' '));
    } catch (e) {
      if (!(e instanceof Stopped)) console.warn('the relief was not made', e);
      idle(sentence(e instanceof Stopped ? e.why : outOfMemory(e) ? 'memory' : 'failed'));
    } finally { clearInterval(watch); }
  }
  idle();
  return box;
}

/** A stored picture of the open house as a source. */
export const storedPicture = (id: string): ReliefSource => ({ id, blob: () => pictureBlob(id) });
/** A picture that is only in this page yet (an address of its bytes). */
export const pagePicture = (id: string, url: string): ReliefSource => ({ id, blob: async () => { try { return await (await fetch(url)).blob(); } catch { return undefined; } } });
