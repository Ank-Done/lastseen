// The camera picture with the spot drawn over it. The phone's place comes from a wall mark it sees; between two
// sights of a mark the motion sensors keep the drawing steady. No WebXR and no BarcodeDetector are needed.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { Anchor, Lens, Pose, Vec3 } from '../model';
import { h } from './dom';
import { tr } from './i18n';
import { frameQuality, lensOf, loadSee } from './ports';
import type { CameraFix, Picture } from './ports';

export interface ArOptions {
  target: () => { at: Vec3; doubt: number } | undefined;
  anchors: Anchor[];
  /** Texts of the marks of this house (see `knownCodes`), so far marks are still recognised. */
  known?: string[];
  /** A new measured place of the phone: position on the floor plan and heading. */
  onFix?: (pos: Vec3, heading: number, doubt: number) => void;
  /** Called with every frame that was looked at (the scan walk uses this). */
  onFrame?: (picture: Picture, hits: import('./ports').CodeHit[], fix: CameraFix | undefined) => void;
  /** Replaces the usual hints (the scan walk has its own). Return undefined to keep the usual one. */
  hint?: (q: { light: number; sharp: number }, hits: import('./ports').CodeHit[]) => string | undefined;
}
export interface ArSession { el: HTMLElement; stop: () => void }

type OrientationCtor = { requestPermission?: () => Promise<'granted' | 'denied'> };

/** iPhone gives the motion sensors only after a tap. Call this inside the tap. */
export async function askMotion(): Promise<boolean> {
  const ctor = (globalThis as { DeviceOrientationEvent?: OrientationCtor }).DeviceOrientationEvent;
  if (!ctor) return false;
  if (typeof ctor.requestPermission !== 'function') return true;
  try { return (await ctor.requestPermission()) === 'granted'; } catch { return false; }
}

const zee = new Vector3(0, 0, 1); const backCamera = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
/** Phone orientation as a rotation from the camera's frame (looks along -z, y up) to a y-up world. */
export function deviceQuat(alpha: number, beta: number, gamma: number, screenAngle: number): Quaternion {
  const e = new Euler(MathUtils.degToRad(beta), MathUtils.degToRad(alpha), -MathUtils.degToRad(gamma), 'YXZ');
  return new Quaternion().setFromEuler(e).multiply(backCamera).multiply(new Quaternion().setFromAxisAngle(zee, -MathUtils.degToRad(screenAngle)));
}

/** Pixel of a house point for a camera pose; undefined when it is behind the camera. */
export function projectPoint(pose: Pose, lens: Lens, p: Vec3): { u: number; v: number; depth: number } | undefined {
  const q = new Quaternion(pose.rot[0], pose.rot[1], pose.rot[2], pose.rot[3]).invert();
  const c = new Vector3(p[0] - pose.pos[0], p[1] - pose.pos[1], p[2] - pose.pos[2]).applyQuaternion(q);
  if (c.z > -0.05) return undefined;
  return { u: lens.cx + (lens.fx * c.x) / -c.z, v: lens.cy - (lens.fy * c.y) / -c.z, depth: -c.z };
}

export async function startAr(o: ArOptions): Promise<ArSession> {
  const video = h('video', { class: 'ar-video', playsInline: true, muted: true, autoplay: true });
  const overlay = h('canvas', { class: 'ar-overlay', 'aria-hidden': 'true' });
  const hint = h('p', { class: 'ar-hint', role: 'status' }, tr('Starting the camera…', 'Abriendo la cámara…'));
  const el = h('div', { class: 'ar' }, video, overlay, hint);
  let stopped = false; let stream: MediaStream | undefined; let timer = 0; let raf = 0;
  const say = (t: string): void => { if (hint.textContent !== t) hint.textContent = t; };
  const stop = (): void => {
    stopped = true; clearInterval(timer); cancelAnimationFrame(raf);
    stream?.getTracks().forEach(t => t.stop()); removeEventListener('deviceorientation', onTurn);
  };

  let devNow: Quaternion | undefined;
  function onTurn(e: DeviceOrientationEvent): void {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    devNow = deviceQuat(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0);
  }
  addEventListener('deviceorientation', onTurn);

  if (!navigator.mediaDevices?.getUserMedia) { say(tr('This browser gives no camera to web pages. The plan still works.', 'Este navegador no da cámara a las páginas. El plano sigue funcionando.')); return { el, stop }; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch {
    say(tr('The camera was not allowed or is not there. Allow it in the browser to see the spot in the picture; the plan still works.', 'No se permitió la cámara o no hay. Permítela en el navegador para ver el punto en la imagen; el plano sigue funcionando.'));
    return { el, stop };
  }
  if (stopped) { stream.getTracks().forEach(t => t.stop()); return { el, stop }; }
  video.srcObject = stream; await video.play().catch(() => undefined);
  const see = await loadSee();
  if (!see) say(tr('This copy of the app cannot read wall marks, so it cannot know where the phone is.', 'Esta copia de la app no puede leer marcas de pared, así que no sabe dónde está el celular.'));

  // The last measured pose, and how the phone was turned at that moment.
  let fix: { pose: Pose; lens: Lens; doubt: number; at: number; dev?: Quaternion } | undefined;
  const grab = document.createElement('canvas'); const g = grab.getContext('2d', { willReadFrequently: true });

  timer = window.setInterval(() => {
    if (!g || video.videoWidth === 0) return;
    const k = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    grab.width = Math.round(video.videoWidth * k); grab.height = Math.round(video.videoHeight * k);
    g.drawImage(video, 0, 0, grab.width, grab.height);
    const img = g.getImageData(0, 0, grab.width, grab.height);
    const picture: Picture = { width: grab.width, height: grab.height, data: img.data };
    const q = frameQuality(picture);
    if (!see) { o.onFrame?.(picture, [], undefined); return; }
    const hits = see.readCodes(picture, o.known ? { known: o.known } : undefined);
    const lens = lensOf(see, grab.width, grab.height);
    const found = hits.some(x => x.kind === 'anchor') ? see.poseFromMarks(hits, lens, o.anchors) : undefined;
    o.onFrame?.(picture, hits, found);
    const own = o.hint?.(q, hits);
    if (own !== undefined) { say(own); if (!found?.ok) return; }
    if (found?.ok) {
      fix = { pose: found.pose, lens: lens.lens, doubt: found.doubt, at: performance.now(), dev: devNow?.clone() };
      const look = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...found.pose.rot));
      o.onFix?.(found.pose.pos, Math.atan2(look.x, look.z), found.doubt);
      if (own === undefined) say(tr('Place found from a wall mark.', 'Lugar encontrado con una marca de pared.'));
    } else if (q.light < 45) say(tr('Too dark to read a mark. Turn on a light.', 'Muy oscuro para leer una marca. Prende una luz.'));
    else if (q.sharp < 4) say(tr('The picture is blurred. Hold the phone still for a moment.', 'La imagen está movida. Mantén quieto el celular un momento.'));
    else if (found && !found.ok && found.why === 'too-small') say(tr('The mark is too small in the picture. Step closer.', 'La marca se ve muy chica. Acércate.'));
    else if (!fix) say(tr('Point the phone at a wall mark, so it knows where it is.', 'Apunta el celular a una marca de pared para que sepa dónde está.'));
    else {
      const sec = Math.round((performance.now() - fix.at) / 1000);
      say(fix.dev && devNow
        ? tr(`Held steady by the motion sensors since the last mark, ${sec} s ago. Show it a mark again after walking.`, `Sostenido por los sensores de movimiento desde la última marca, hace ${sec} s. Muéstrale otra marca después de caminar.`)
        : tr(`No motion sensors: the spot is right only while the phone stays as it was at the last mark, ${sec} s ago.`, `Sin sensores de movimiento: el punto es correcto solo mientras el celular siga como en la última marca, hace ${sec} s.`));
    }
  }, 450);

  const draw = (): void => {
    if (stopped) return; raf = requestAnimationFrame(draw);
    const w = overlay.clientWidth, hgt = overlay.clientHeight; if (!w || !hgt) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (overlay.width !== Math.round(w * dpr)) { overlay.width = Math.round(w * dpr); overlay.height = Math.round(hgt * dpr); }
    const c = overlay.getContext('2d'); if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, hgt);
    const t = o.target(); if (!fix || !t) return;
    let rot = new Quaternion(...fix.pose.rot);
    if (fix.dev && devNow) rot = rot.multiply(fix.dev.clone().invert()).multiply(devNow); // turn since the mark
    const pose: Pose = { pos: fix.pose.pos, rot: [rot.x, rot.y, rot.z, rot.w] };
    // The video covers the box: same scale both ways, centred.
    const s = Math.max(w / fix.lens.width, hgt / fix.lens.height);
    const ox = (w - fix.lens.width * s) / 2, oy = (hgt - fix.lens.height * s) / 2;
    const p = projectPoint(pose, fix.lens, t.at);
    const est = t.doubt > 0.35; c.strokeStyle = est ? '#d98e04' : '#e4007c'; c.fillStyle = c.strokeStyle; c.lineWidth = 4;
    const x = p ? ox + p.u * s : NaN, y = p ? oy + p.v * s : NaN;
    if (p && x > 0 && x < w && y > 0 && y < hgt) {
      const r = Math.max(14, ((fix.lens.fx * t.doubt) / p.depth) * s);
      if (est) c.setLineDash([10, 8]);
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      c.beginPath(); c.arc(x, y, 5, 0, Math.PI * 2); c.fill();
    } else {
      // Off the picture: an arrow at the edge shows which way to turn.
      const cam = new Vector3(t.at[0] - pose.pos[0], t.at[1] - pose.pos[1], t.at[2] - pose.pos[2]).applyQuaternion(rot.clone().invert());
      const ang = Math.atan2(-cam.y, cam.x); const cx = w / 2, cy = hgt / 2; const rad = Math.min(w, hgt) / 2 - 34;
      c.save(); c.translate(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad); c.rotate(ang);
      c.beginPath(); c.moveTo(22, 0); c.lineTo(-12, -16); c.lineTo(-12, 16); c.closePath(); c.fill(); c.restore();
    }
  };
  draw();
  return { el, stop };
}
