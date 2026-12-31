// The doors to the other parts. Each part is loaded only when a screen needs it, and the app still opens when a
// part is missing from a build: the screen then says plainly what it cannot do.
import qrcode from 'qrcode-generator';
import { ANCHOR_CODE, THING_CODE } from '../model';
import type { Anchor, House, Lens, Place, Pose } from '../model';

export type P2 = [number, number];
export interface Picture { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export interface CodeHit { text: string; kind: 'anchor' | 'thing' | 'other'; id: string; corners: [P2, P2, P2, P2]; sharp: number }
export interface SureLens { lens: Lens; focalDoubt: number; from: 'exif' | 'marks' | 'guess' }
export type CameraFix =
  | { ok: true; pose: Pose; doubt: number; turnDoubt: number; used: string[]; pixelError: number; other?: Pose }
  | { ok: false; why: 'no-known-anchor' | 'too-small' | 'does-not-fit' };
export interface AnchorMap { anchors: Anchor[]; cameras: { id: string; pose: Pose }[]; thrownOut: { id: string; why: string }[]; notConnected: string[]; floor: string; pixelError?: number; lenses?: { width: number; height: number; lens: SureLens }[]; message: string }
export interface Cloud { count: number; positions: Float32Array; colours: Uint8Array }
export type Placed = { ok: true; places: { place: Place; thingId?: string }[] } | { ok: false; why: string };
export interface WalkPhoto { id: string; lens: Lens | SureLens; hits: CodeHit[] }

/** The calls of src/see that the screens use (see src/see/README.md). */
export interface See {
  /** `known`: the texts of this house's marks and labels, so one too far to read letter by letter is still recognised. */
  readCodes(picture: Picture, opts?: { maxSide?: number; known?: string[] }): CodeHit[];
  makeCode(kind: 'anchor' | 'thing', id: string, sizeMetres: number, name?: string): { svg: string; widthMm: number; heightMm: number; text: string };
  lensFromExif(file: ArrayBuffer | Uint8Array, width: number, height: number): SureLens | null;
  lensGuess(width: number, height: number): SureLens;
  poseFromMarks(hits: CodeHit[], lens: Lens | SureLens, anchors: Anchor[]): CameraFix;
  solveAnchors(photos: WalkPhoto[], sizes: Record<string, number> | Anchor[], opts?: { cameraHeight?: number }): AnchorMap;
  placeThing(photo: { lens: Lens | SureLens; hits: CodeHit[] }, house: House, ask: { thingId?: string; labelSizes: Record<string, number>; camera?: CameraFix }): Placed;
  loadScan(file: ArrayBuffer | Uint8Array, kind: 'glb' | 'ply' | 'obj', maxPoints?: number): Cloud;
}

// The eyes may come as one index.ts or as their separate files; either way they are loaded only on demand.
const seeFiles = import.meta.glob('../see/{index,codes,lens,pose,solve,place,scan}.ts');
let seeLoaded: Promise<See | undefined> | undefined;
/** The eyes of the app, or undefined when this build has none. */
export function loadSee(): Promise<See | undefined> {
  seeLoaded ??= (async () => {
    try {
      const index = seeFiles['../see/index.ts'];
      const parts = index ? [await index()] : await Promise.all(Object.values(seeFiles).map(load => load()));
      const m = Object.assign({}, ...(parts as object[])) as Partial<See>;
      const needed: (keyof See)[] = ['readCodes', 'makeCode', 'lensGuess', 'lensFromExif', 'poseFromMarks', 'solveAnchors', 'placeThing', 'loadScan'];
      return needed.every(k => typeof m[k] === 'function') ? (m as See) : undefined;
    } catch (e) { console.warn('src/see did not load', e); return undefined; }
  })();
  return seeLoaded;
}

const agentFiles = import.meta.glob('../agent/index.ts');
export interface Assistant { setTools?: (tools: unknown) => void }
export interface AgentPart { mountAssistant?: (el: HTMLElement, tools: unknown, opts?: { lang?: string }) => Promise<Assistant> | Assistant }
export async function loadAgent(): Promise<AgentPart | undefined> {
  const load = Object.values(agentFiles)[0]; if (!load) return undefined;
  try { return (await load()) as AgentPart; } catch (e) { console.warn('src/agent did not load', e); return undefined; }
}

/** A mark for printing: the eyes' own drawing when they are there, otherwise the same idea drawn here
 *  (a QR code inside a black square frame whose outer edge is `sizeMetres`). */
export async function markSvg(kind: 'anchor' | 'thing', id: string, sizeMetres: number, name?: string): Promise<{ svg: string; widthMm: number; heightMm: number }> {
  const see = await loadSee();
  if (see) { try { return see.makeCode(kind, id, sizeMetres, name); } catch (e) { console.warn(e); } }
  const text = (kind === 'anchor' ? ANCHOR_CODE : THING_CODE) + id;
  const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(); const mm = sizeMetres * 1000; const frame = mm * 0.08; const quiet = mm * 0.1;
  const cell = (mm - 2 * frame - 2 * quiet) / n; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${(frame + quiet + c * cell).toFixed(3)} ${(frame + quiet + r * cell).toFixed(3)}h${cell.toFixed(3)}v${cell.toFixed(3)}h-${cell.toFixed(3)}z`;
  const textH = name ? Math.max(3, mm * 0.09) : 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${mm}mm" height="${mm + textH * 1.5}mm" viewBox="0 0 ${mm} ${mm + textH * 1.5}">`
    + `<rect width="${mm}" height="${mm}" fill="#000"/><rect x="${frame}" y="${frame}" width="${mm - 2 * frame}" height="${mm - 2 * frame}" fill="#fff"/><path d="${d}" fill="#000"/>`
    + (name ? `<text x="0" y="${mm + textH * 1.1}" font-family="sans-serif" font-size="${textH}">${name.replace(/[<&>]/g, '')}</text>` : '') + '</svg>';
  return { svg, widthMm: mm, heightMm: mm + textH * 1.5 };
}

/** Pixels of a picture file, turned upright, at most `maxSide` on its long side. */
export async function pictureFromFile(file: Blob, maxSide = 3000): Promise<{ picture: Picture; url: string; bytes: ArrayBuffer }> {
  const bytes = await file.arrayBuffer();
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d', { willReadFrequently: true }); if (!g) throw new Error('no canvas');
  g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  const img = g.getImageData(0, 0, c.width, c.height);
  return { picture: { width: c.width, height: c.height, data: img.data }, url: c.toDataURL('image/jpeg', 0.8), bytes };
}

/** How good a frame is for reading marks: brightness 0..255 and a sharpness number (higher is sharper). */
export function frameQuality(p: Picture): { light: number; sharp: number } {
  const { width: w, height: hgt, data } = p; const step = Math.max(2, Math.floor(Math.min(w, hgt) / 120));
  let sum = 0, n = 0, lap = 0;
  const lum = (x: number, y: number): number => { const i = (y * w + x) * 4; return 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0); };
  for (let y = step; y < hgt - step; y += step) for (let x = step; x < w - step; x += step) {
    const c = lum(x, y); sum += c; n++;
    const l = 4 * c - lum(x - 1, y) - lum(x + 1, y) - lum(x, y - 1) - lum(x, y + 1); lap += l * l;
  }
  return n ? { light: sum / n, sharp: Math.sqrt(lap / n) } : { light: 0, sharp: 0 };
}

const LENS_KEY = 'lastseen.lenses';
type KeptLens = { width: number; height: number; lens: SureLens };
const lensesKept = (): KeptLens[] => { try { const v = JSON.parse(localStorage.getItem(LENS_KEY) ?? '[]') as KeptLens[]; return Array.isArray(v) ? v : []; } catch { return []; } };
/** Remembers lenses that a walk measured from its own marks. They belong to this device's camera, so they stay on this device. */
export function keepLenses(list: KeptLens[]): void {
  const all = lensesKept().filter(k => !list.some(l => l.width === k.width && l.height === k.height));
  try { localStorage.setItem(LENS_KEY, JSON.stringify([...list, ...all].slice(0, 8))); } catch { /* private mode: the guess is used again next time */ }
}
/** The best lens known for a picture of this size: what the file itself says, else what a walk measured, else a guess. */
export function lensOf(see: See, width: number, height: number, bytes?: ArrayBuffer): SureLens {
  const exif = bytes ? see.lensFromExif(bytes, width, height) : null; if (exif) return exif;
  return lensesKept().find(k => k.width === width && k.height === height && k.lens?.lens?.fx > 0)?.lens ?? see.lensGuess(width, height);
}

/** The texts of every mark and label of a house, for `readCodes`. */
export const knownCodes = (house: House, things: { id: string }[]): string[] => [...house.anchors.map(a => ANCHOR_CODE + a.id), ...things.map(t => THING_CODE + t.id)];

/** A plain QR code of any text (an invitation link), as SVG that scales with its box. */
export function qrSvg(text: string): string {
  const qr = qrcode(0, 'L'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(); const q = 3; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
