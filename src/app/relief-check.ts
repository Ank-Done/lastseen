// A measurement, not a part of the app: it is loaded only when a check script asks for it (see shell.ts), and
// answers how far a relief is from the truth. The truth is the furnished demo house itself: a picture is drawn from a
// camera whose place is known, with the real printable wall marks hanging where the house says they hang, walls at
// their full height and a ceiling. The relief is then made the same way as for a person's photo (the camera's place
// is found from the marks in the drawn picture, not handed over), and every point is compared with the surface the
// same pixel truly shows.
import * as THREE from 'three';
import type { Vec3 } from '../model';
import { floorOf } from '../see/place';
import { markSvg } from './ports';
import { buildRelief, reliefMesh, reliefPoint } from './relief';
import type { HouseView } from './view3d';
import { inside, roomOf } from './words';
import type { Book } from './world';

interface Inner { scene: THREE.Scene; renderer: THREE.WebGLRenderer; house: THREE.Group; marks: THREE.Group; things: THREE.Group; personGroup: THREE.Group; canvas: HTMLCanvasElement; size: THREE.Vector2; draw(): void }
const W = 1280, H = 960, F = 960;
const q = (xs: number[], p: number): number => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };
const cm = (m: number): number => Math.round(m * 1000) / 10;

export interface SceneResult {
  scene: string; why?: string; tiedTo?: string; agree?: number; beyond?: number; cameraOffCm?: number;
  /** After tying to the room: distance of each kept point from the true surface of its pixel. */
  tied?: { medianCm: number; p90Cm: number; outsideRoom: number; kept: number };
  /** Before: the unit from the mark alone, nothing cut. */
  markOnly?: { medianCm: number; p90Cm: number; outsideRoom: number };
  picture?: string;
}

export async function reliefCheck(view: HouseView, book: Book, show?: string): Promise<SceneResult[]> {
  const v = view as unknown as Inner;
  const added: THREE.Object3D[] = []; const undo: (() => void)[] = [];
  // The real marks, as printed, where the house says they hang.
  for (const a of book.house.anchors) {
    if (!a.pose) continue;
    const m = await markSvg('anchor', a.id, a.size, a.name);
    const img = new Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(m.svg)}`; await img.decode();
    const c = document.createElement('canvas'); c.width = Math.round(m.widthMm * 6); c.height = Math.round(m.heightMm * 6);
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(m.widthMm / 1000, m.heightMm / 1000), new THREE.MeshBasicMaterial({ map: tex }));
    // The square of the mark is centred on the anchor; its caption hangs below.
    plane.position.set(0, -(m.heightMm - m.widthMm) / 2000, 0.006);
    const g = new THREE.Group(); g.position.set(...a.pose.pos); g.quaternion.set(...a.pose.rot); g.add(plane);
    v.scene.add(g); added.push(g);
  }
  // Walls to their full height and a ceiling: the model on screen is cut open, a photo is not.
  v.house.traverse(o => {
    const mesh = o as THREE.Mesh; const p = (mesh.geometry as THREE.BoxGeometry | undefined)?.parameters;
    const colour = (mesh.material as THREE.MeshLambertMaterial | undefined)?.color?.getHex();
    if (!mesh.isMesh || mesh.geometry?.type !== 'BoxGeometry' || !p || colour !== 0xfbfaf5 || !(Math.abs(p.depth - 0.09) < 1e-6) || !(p.height <= 1.2 + 1e-6)) return;
    const room = roomOf(book.house.rooms, [mesh.position.x, mesh.position.y, mesh.position.z]) ?? book.house.rooms.find(r => Math.abs(floorOf(r) + p.height / 2 - mesh.position.y) < 0.01);
    const full = room?.height ?? 2.5; const y0 = mesh.position.y - p.height / 2; const was = { s: mesh.scale.y, y: mesh.position.y, t: mesh.scale.z };
    // Thin as paint, so that the wall's face is where the plan has its line and the marks hang on it.
    mesh.scale.y = full / p.height; mesh.position.y = y0 + full / 2; mesh.scale.z = 0.1; undo.push(() => { mesh.scale.y = was.s; mesh.position.y = was.y; mesh.scale.z = was.t; });
  });
  for (const r of book.house.rooms) {
    const shape = new THREE.Shape(r.floor.map(([x, z]) => new THREE.Vector2(x, z)));
    const lid = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: 0xe9e6dc, side: THREE.DoubleSide }));
    lid.rotation.x = Math.PI / 2; lid.position.y = floorOf(r) + r.height; v.scene.add(lid); added.push(lid);
  }
  const hidden = [v.marks, v.personGroup, ...v.scene.children.filter(o => o.userData.focus)].filter(o => o.visible); for (const o of hidden) o.visible = false;
  const solid: THREE.Object3D[] = [v.house, v.things, ...added];
  const out: SceneResult[] = [];
  const ratio = v.renderer.getPixelRatio();
  try {
    for (const a of book.house.anchors) {
      if (!a.pose) continue;
      const rot = new THREE.Quaternion(...a.pose.rot); const n = new THREE.Vector3(0, 0, 1).applyQuaternion(rot); const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rot);
      const at = new THREE.Vector3(...a.pose.pos);
      const room = roomOf(book.house.rooms, [at.x + n.x * 0.4, at.y, at.z + n.z * 0.4]); if (!room) { out.push({ scene: a.id, why: 'the mark hangs in no room' }); continue; }
      for (const [dist, side] of [[2.4, 0.6], [1.7, -0.5]] as const) {
        const name = `${a.id} from ${dist} m`;
        let d: number = dist; let eye = at.clone().addScaledVector(n, d).addScaledVector(right, side);
        while (d > 1 && !inside(room.floor, eye.x, eye.z)) { d -= 0.3; eye = at.clone().addScaledVector(n, d).addScaledVector(right, side * d / dist); }
        if (!inside(room.floor, eye.x, eye.z)) { out.push({ scene: name, why: 'no place to stand in the room' }); continue; }
        eye.y = floorOf(room) + 1.45;
        const cam = new THREE.PerspectiveCamera((2 * Math.atan(H / 2 / F) * 180) / Math.PI, W / H, 0.05, 60);
        cam.position.copy(eye); cam.lookAt(at.x - right.x * side * 0.4, floorOf(room) + 1.05, at.z - right.z * side * 0.4); cam.updateMatrixWorld();
        v.renderer.setPixelRatio(1); v.renderer.setSize(W, H, false); v.renderer.setClearColor(0xdfe7ea, 1); v.renderer.render(v.scene, cam);
        // Read in the same step as the drawing: the canvas is emptied afterwards.
        const url = v.canvas.toDataURL('image/jpeg', 0.92);
        const blob = await (await fetch(url)).blob();
        const picture = show === name ? url : undefined;
        if (!blob) { out.push({ scene: name, why: 'no picture' }); continue; }
        let relief;
        try { relief = await buildRelief(book, { id: name, blob: async () => blob, lens: { width: W, height: H, fx: F, fy: F, cx: W / 2, cy: H / 2 } }, new AbortController().signal, { bytes: () => undefined, phase: () => undefined }); }
        catch (e) { out.push({ scene: name, why: String((e as Error).message), picture }); continue; }
        const ray = new THREE.Raycaster(); const kx = W / relief.width, ky = H / relief.height;
        const tied: number[] = [], mark: number[] = []; let tiedOut = 0, markOut = 0, markAll = 0, seenPixels = 0;
        const y0 = floorOf(room), y1 = y0 + room.height;
        const outside = (p: Vec3): boolean => p[1] < y0 - 0.1 || p[1] > y1 + 0.1 || !nearInside(room.floor, p[0], p[2], 0.1);
        for (let y = 5; y < relief.height; y += 12) for (let x = 5; x < relief.width; x += 12) {
          ray.setFromCamera(new THREE.Vector2(((x + 0.5) * kx / W) * 2 - 1, 1 - ((y + 0.5) * ky / H) * 2), cam);
          const hit = ray.intersectObjects(solid, true).find(h => (h.object as THREE.Mesh).isMesh && !h.object.userData.relief);
          if (!hit) continue; seenPixels++;
          const truth: Vec3 = [hit.point.x, hit.point.y, hit.point.z]; const i = y * relief.width + x;
          const far = (p: Vec3): number => Math.hypot(p[0] - truth[0], p[1] - truth[1], p[2] - truth[2]);
          const zt = relief.z[i]!; if (Number.isFinite(zt)) { const p = reliefPoint(relief, x, y, zt); tied.push(far(p)); if (outside(p)) tiedOut++; }
          const zm = relief.zMarkOnly?.[i]; if (zm !== undefined && zm > 0) { const p = reliefPoint(relief, x, y, zm); mark.push(far(p)); markAll++; if (outside(p)) markOut++; }
        }
        await new Promise(r => setTimeout(r, 30));
        out.push({
          scene: name, tiedTo: relief.tiedTo, agree: Math.round(relief.agree * 100) / 100, beyond: Math.round(relief.beyond * 100) / 100, picture,
          cameraOffCm: cm(Math.hypot(relief.pose.pos[0] - eye.x, relief.pose.pos[1] - eye.y, relief.pose.pos[2] - eye.z)),
          tied: { medianCm: cm(q(tied, 0.5)), p90Cm: cm(q(tied, 0.9)), outsideRoom: Math.round((tiedOut / Math.max(1, tied.length)) * 100) / 100, kept: Math.round((tied.length / Math.max(1, seenPixels)) * 100) / 100 },
          markOnly: markAll ? { medianCm: cm(q(mark, 0.5)), p90Cm: cm(q(mark, 0.9)), outsideRoom: Math.round((markOut / markAll) * 100) / 100 } : undefined,
        });
        if (show === name) { const made = reliefMesh(relief); view.setRelief(made.mesh, relief.pose.pos, made.middle); }
      }
    }
  } finally {
    for (const o of added) v.scene.remove(o); for (const u of undo) u(); for (const o of hidden) o.visible = true;
    v.renderer.setClearColor(0x000000, 0); v.renderer.setPixelRatio(ratio); v.renderer.setSize(v.size.x, v.size.y, false); v.draw();
  }
  return out;
}

/** Inside the floor, or within `by` metres of its edge. */
function nearInside(poly: [number, number][], x: number, z: number, by: number): boolean {
  if (inside(poly, x, z)) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!; const ex = b[0] - a[0], ez = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez || 1)));
    if (Math.hypot(x - a[0] - t * ex, z - a[1] - t * ez) <= by) return true;
  }
  return false;
}
