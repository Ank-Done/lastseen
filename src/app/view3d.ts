// The house as a small architect's model: floors in strong pigment, white walls cut low so that one can look in.
// Draws only when something changed, so a phone does not get warm showing a still house.
import { floorOf } from '../see/place';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Answer, Place, Room, Vec3 } from '../model';
import { currentPlaces, seenParts } from './answer';
import { h, reducedMotion } from './dom';
import { furnitureModel, shownScale, thingModel } from './models';
import { tr } from './i18n';
import type { Focus } from './state';
import type { Person } from './words';
import { centre, roomName, roomOf } from './words';
import type { Book, Furniture } from './world';

export const PIGMENTS = ['#f2c544', '#f29a4e', '#c8714b', '#e7e1d2', '#b99ad9', '#5aa6d8', '#7cc7b2', '#e58f9b', '#9bbf5a'];
const ROSA = 0xe4007c, OCRE = 0xd98e04, ANIL = 0x1b2a6b, WALL = 0xfbfaf5, GROUND = 0xe3e8e6;
const WALL_H = 1.2, WALL_T = 0.09;

export interface Spot { x: number; y: number; r: number; visible: boolean }

export class HouseView {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  private readonly controls: OrbitControls;
  private readonly labels: HTMLElement;
  private house = new THREE.Group();
  private marks = new THREE.Group();
  private things = new THREE.Group();
  private personGroup = new THREE.Group();
  private book: Book | undefined;
  private focusAt: Vec3 | undefined;
  private focusDoubt = 0;
  private tops: Furniture[] = [];
  private roomLabels: { el: HTMLElement; at: THREE.Vector3 }[] = [];
  private pending = 0;
  private flight = 0;
  private mode: 'orbit' | 'eye' = 'orbit';
  private size = new THREE.Vector2(1, 1);
  private bounds = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(8, 2, 8));
  onPick: ((thingId: string) => void) | undefined;
  /** Called after each drawn frame, for overlays that follow the spot. */
  onFrame: (() => void) | undefined;

  constructor(private readonly host: HTMLElement) {
    this.canvas = h('canvas', { class: 'house-canvas', tabIndex: 0, role: 'img' });
    this.labels = h('div', { class: 'house-labels', 'aria-hidden': 'true' });
    host.append(this.canvas, this.labels);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xcfd6dc, 1.9));
    const sun = new THREE.DirectionalLight(0xfff4e2, 2.1);
    sun.position.set(-6, 14, -5); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera; c.left = -14; c.right = 14; c.top = 14; c.bottom = -14; c.near = 1; c.far = 40;
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
    sun.target.position.set(4, 0, 4.5);
    this.scene.add(sun, sun.target, this.house, this.marks, this.things, this.personGroup);
    this.personGroup.visible = false;
    this.buildPerson();

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = false;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    this.controls.minDistance = 1.5; this.controls.maxDistance = 60;
    this.controls.addEventListener('change', () => this.invalidate());

    this.canvas.addEventListener('keydown', e => this.onKey(e));
    let down: [number, number] | undefined;
    this.canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    this.canvas.addEventListener('pointerup', e => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e);
      down = undefined;
    });
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  // ---------- building ----------

  setBook(book: Book, askerId: string): void {
    this.book = book;
    this.house.clear(); this.marks.clear(); this.labels.replaceChildren(); this.roomLabels = [];
    const box = new THREE.Box3();
    // Only what this person may know is built. A room that is not theirs is not in the model at all.
    const seen = seenParts(book, askerId); const rooms = seen.rooms;
    rooms.forEach(room => {
      const i = book.house.rooms.indexOf(room);
      this.house.add(this.floor(room, PIGMENTS[i % PIGMENTS.length] as string));
      for (const w of this.walls(room, book)) this.house.add(w);
      for (const [x, z] of room.floor) box.expandByPoint(new THREE.Vector3(x, 0, z));
      const [cx, cz] = centre(room);
      const el = h('span', { class: 'room-label' }, roomName(book, room));
      this.labels.append(el);
      this.roomLabels.push({ el, at: new THREE.Vector3(cx, 0.02, cz) });
    });
    if (rooms.length === 0) box.set(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 0, 2));
    box.max.y = 2; this.bounds = box;
    const mid = box.getCenter(new THREE.Vector3()); const span = box.getSize(new THREE.Vector3());
    const ground = new THREE.Mesh(new THREE.CircleGeometry(Math.max(span.x, span.z) * 2.2, 64), new THREE.MeshLambertMaterial({ color: GROUND }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(mid.x, -0.012, mid.z); ground.receiveShadow = true;
    this.house.add(ground);
    this.tops = seen.furniture;
    for (const f of seen.furniture) { const room = rooms.find(r => r.id === f.roomId); const m = furnitureModel(f, room && centre(room)); if (room) m.position.y += floorOf(room); this.house.add(m); }
    for (const a of seen.anchors) if (a.pose) this.marks.add(this.anchor(a.pose.pos, a.pose.rot, a.size));
    this.canvas.setAttribute('aria-label', tr(
      `A model of ${book.house.name || 'the house'} with ${rooms.length} rooms, seen from above. Arrow keys turn it, plus and minus zoom.`,
      `Maqueta de ${book.house.name || 'la casa'} con ${rooms.length} cuartos, vista desde arriba. Las flechas la giran, más y menos acercan.`));
    this.refreshThings(askerId);
    this.overview(false);
  }

  /** Draws every thing whose place this person may know. */
  refreshThings(askerId: string): void {
    if (!this.book) return;
    this.things.clear();
    for (const { thing, answer } of currentPlaces(this.book, askerId)) {
      if (answer.state !== 'measured' && answer.state !== 'estimated') continue;
      const p = answer.last.place.at;
      // A thing rests on what is under it: the top of a piece of furniture when the report was made about there, else its own height.
      const under = this.tops.find(f => p[0] >= f.min[0] - 0.05 && p[0] <= f.max[0] + 0.05 && p[2] >= f.min[2] - 0.05 && p[2] <= f.max[2] + 0.05 && Math.abs(f.max[1] - p[1]) < 0.3);
      const room = roomOf(this.book.house.rooms, p); const ground = room ? floorOf(room) : 0;
      // A place given by hand has no true height: the thing is shown on the floor. A measured one keeps its height,
      // on a slim stand when the model has nothing under it (a table of your home that was never drawn).
      const y = under ? under.max[1] : answer.last.place.how === 'by-hand' ? ground : Math.max(ground, p[1] - 0.03);
      if (!under && y - ground > 0.15) {
        const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, y - ground, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }));
        stand.position.set(p[0], ground + (y - ground) / 2, p[2]); stand.castShadow = true;
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.012, 24), new THREE.MeshLambertMaterial({ color: 0xffffff }));
        plate.position.set(p[0], y - 0.004, p[2]); plate.castShadow = true; plate.receiveShadow = true;
        this.things.add(stand, plate);
      }
      const model = thingModel([thing.name, ...thing.otherNames], thing.colour ?? '#555555');
      const m = model.object; m.userData.thingId = thing.id; m.userData.size = model.size;
      let turn = 0; for (const ch of thing.id) turn = (turn * 31 + ch.charCodeAt(0)) % 628;
      m.rotation.y = turn / 100; m.position.set(p[0], y + 0.004, p[2]);
      const reach = Math.max(0.1, (model.size * shownScale(model.size, false)) / 2 + 0.03);
      const halo = new THREE.Mesh(new THREE.RingGeometry(reach, reach + 0.022, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
      halo.rotation.x = -Math.PI / 2; halo.position.set(p[0], y + 0.003, p[2]); halo.userData.halo = true;
      this.things.add(m, halo);
    }
    this.scaleThings(this.mode === 'eye');
    this.invalidate();
  }

  /** Things are enlarged in the model seen from above, and near their true size at eye height. */
  private scaleThings(eye: boolean): void {
    for (const o of this.things.children) {
      if (o.userData.halo) { o.visible = !eye; continue; }
      const size = o.userData.size as number | undefined; if (size) o.scale.setScalar(shownScale(size, eye));
    }
  }

  private floor(room: Room, colour: string): THREE.Mesh {
    const shape = new THREE.Shape(room.floor.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ShapeGeometry(shape); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: colour }));
    m.position.y = floorOf(room); m.receiveShadow = true;
    return m;
  }

  private walls(room: Room, book: Book): THREE.Mesh[] {
    // The model is cut open at WALL_H so one can look in; a room lower than that keeps its own height.
    const wallH = Math.min(WALL_H, room.height);
    const out: THREE.Mesh[] = []; const mat = new THREE.MeshLambertMaterial({ color: WALL });
    const n = room.floor.length;
    for (let i = 0; i < n; i++) {
      const [ax, az] = room.floor[i] as [number, number]; const [bx, bz] = room.floor[(i + 1) % n] as [number, number];
      const len = Math.hypot(bx - ax, bz - az); if (len < 0.05) continue;
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      // Doors on this edge become gaps.
      const gaps: [number, number][] = [];
      for (const d of book.doors) {
        const t = (d.at[0] - ax) * ux + (d.at[1] - az) * uz;
        const off = Math.abs((d.at[0] - ax) * uz - (d.at[1] - az) * ux);
        if (off < 0.08 && t > 0 && t < len) gaps.push([Math.max(0, t - d.width / 2), Math.min(len, t + d.width / 2)]);
      }
      gaps.sort((p, q) => p[0] - q[0]);
      let from = 0;
      const piece = (t0: number, t1: number): void => {
        if (t1 - t0 < 0.03) return;
        const g = new THREE.BoxGeometry(t1 - t0 + WALL_T, wallH, WALL_T);
        const m = new THREE.Mesh(g, mat); const mid = (t0 + t1) / 2;
        m.position.set(ax + ux * mid, floorOf(room) + wallH / 2, az + uz * mid);
        m.rotation.y = -Math.atan2(uz, ux); m.castShadow = true; m.receiveShadow = true;
        out.push(m);
      };
      for (const [g0, g1] of gaps) { piece(from, g0); from = g1; }
      piece(from, len);
    }
    return out;
  }

  private anchor(pos: Vec3, rot: [number, number, number, number], size: number): THREE.Object3D {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.6, size * 0.6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    inner.position.z = 0.002; const dot = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.25, size * 0.25), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    dot.position.z = 0.004; g.add(outer, inner, dot);
    g.position.set(pos[0], pos[1], pos[2]); g.quaternion.set(rot[0], rot[1], rot[2], rot[3]);
    return g;
  }

  private buildPerson(): void {
    const mat = new THREE.MeshLambertMaterial({ color: ANIL });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.9, 4, 14), mat); body.position.y = 0.72;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), mat); head.position.y = 1.52;
    const nose = new THREE.Shape([new THREE.Vector2(-0.22, -0.1), new THREE.Vector2(0.22, -0.1), new THREE.Vector2(0, -0.62)]);
    const tip = new THREE.Mesh(new THREE.ShapeGeometry(nose), new THREE.MeshBasicMaterial({ color: ANIL, transparent: true, opacity: 0.85 }));
    tip.rotation.x = -Math.PI / 2; tip.position.y = 0.02; // points along +z once laid flat
    body.castShadow = head.castShadow = true;
    this.personGroup.add(body, head, tip);
  }

  // ---------- what is shown ----------

  setPerson(p: Person | undefined): void {
    this.personGroup.visible = !!p && this.mode === 'orbit';
    if (p) { this.personGroup.position.set(p.at[0], 0, p.at[1]); this.personGroup.rotation.y = p.heading; }
    if (p && this.mode === 'eye') this.placeEye(p);
    this.invalidate();
  }

  setFocus(focus: Focus | undefined, fly = true): void {
    for (const o of [...this.scene.children]) if (o.userData.focus) this.scene.remove(o);
    this.focusAt = undefined;
    const a: Answer | undefined = focus?.answer;
    const place: Place | undefined = focus?.sighting?.place ?? (a && (a.state === 'measured' || a.state === 'estimated') ? a.last.place : undefined);
    if (place) {
      const est = place.doubt > 0.35; const colour = est ? OCRE : ROSA;
      const [x, y, z] = place.at; this.focusAt = place.at; this.focusDoubt = place.doubt;
      const g = new THREE.Group(); g.userData.focus = true;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(place.doubt, 64), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: est ? 0.2 : 0.3, depthWrite: false, side: THREE.DoubleSide }));
      disc.rotation.x = -Math.PI / 2; disc.position.set(x, y + 0.02, z);
      g.add(disc);
      // The edge of the doubt: a full line when measured, broken when only estimated.
      const segs = est ? 28 : 1;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2; const len = est ? (Math.PI * 2) / segs * 0.55 : Math.PI * 2;
        const ring = new THREE.Mesh(new THREE.RingGeometry(place.doubt, place.doubt + Math.max(0.018, place.doubt * 0.06), 48, 1, a0, len), new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, depthTest: false }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(x, y + 0.025, z); ring.renderOrder = 5; g.add(ring);
      }
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.1, 8), new THREE.MeshBasicMaterial({ color: colour }));
      pole.position.set(x, y + 0.62, z);
      const flag = new THREE.Mesh(new THREE.SphereGeometry(0.07, 18, 12), new THREE.MeshBasicMaterial({ color: colour }));
      flag.position.set(x, y + 1.2, z);
      g.add(pole, flag);
      this.scene.add(g);
      if (fly && this.mode === 'orbit') this.flyTo(place.at, place.doubt);
    } else if (fly && this.mode === 'orbit') this.overview(true);
    this.invalidate();
  }

  overview(animate = true): void {
    const mid = this.bounds.getCenter(new THREE.Vector3()); const span = this.bounds.getSize(new THREE.Vector3());
    const reach = Math.max(span.x, span.z, 4);
    const narrow = this.size.x < this.size.y;
    const dist = reach * (narrow ? 3.1 : 1.55);
    this.moveCamera(new THREE.Vector3(mid.x - dist * 0.42, dist * 0.78, mid.z + dist * 0.66), new THREE.Vector3(mid.x, 0, mid.z), animate);
  }

  flyTo(at: Vec3, doubt: number): void {
    const target = new THREE.Vector3(at[0], at[1], at[2]);
    const mid = this.bounds.getCenter(new THREE.Vector3());
    // Come in from the middle of the house, so walls are behind the spot and not in front of it.
    const from = new THREE.Vector3(mid.x - target.x, 0, mid.z - target.z);
    if (from.lengthSq() < 0.01) from.set(-1, 0, 1);
    from.normalize();
    // Far enough that the room around the spot stays in the picture: a place means little without its surroundings.
    const dist = 6.2 + doubt * 2.5;
    this.moveCamera(new THREE.Vector3(target.x + from.x * dist * 0.8, target.y + dist * 0.85, target.z + from.z * dist * 0.8), target, true);
  }

  /** Shows two places at once: the person and what they are looking for. */
  frame(a: Vec3, b: Vec3): void {
    if (this.mode !== 'orbit') return;
    const mid = new THREE.Vector3((a[0] + b[0]) / 2, 0.4, (a[2] + b[2]) / 2);
    const apart = Math.hypot(a[0] - b[0], a[2] - b[2]);
    const dist = Math.max(7, apart * (this.size.x < this.size.y ? 2.6 : 1.7) + 5);
    this.moveCamera(new THREE.Vector3(mid.x - dist * 0.3, dist * 0.82, mid.z + dist * 0.5), mid, true);
  }

  private moveCamera(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean): void {
    cancelAnimationFrame(this.flight);
    if (!animate || reducedMotion()) {
      this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); this.invalidate(); return;
    }
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone(); const start = performance.now(); const dur = 1300;
    const lift = Math.min(3, p0.distanceTo(pos) * 0.18);
    const tick = (): void => {
      const k = Math.min(1, (performance.now() - start) / dur); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.camera.position.lerpVectors(p0, pos, e); this.camera.position.y += Math.sin(Math.PI * e) * lift;
      this.controls.target.lerpVectors(t0, target, e); this.controls.update(); this.draw();
      if (k < 1) this.flight = requestAnimationFrame(tick);
    };
    this.flight = requestAnimationFrame(tick);
  }

  /** 'eye' looks through the person's eyes (the stand-in for a phone camera on a laptop). */
  setMode(mode: 'orbit' | 'eye', p?: Person): void {
    if (mode === 'orbit' && this.mode === 'orbit') return;
    this.mode = mode; this.controls.enabled = mode === 'orbit';
    cancelAnimationFrame(this.flight);
    this.scaleThings(mode === 'eye');
    if (mode === 'eye' && p) { this.camera.fov = 62; this.placeEye(p); this.personGroup.visible = false; }
    else { this.camera.fov = 32; this.overview(false); }
    this.camera.updateProjectionMatrix(); this.invalidate();
  }

  private placeEye(p: Person): void {
    this.camera.position.set(p.at[0], 1.55, p.at[1]);
    this.camera.lookAt(p.at[0] + Math.sin(p.heading) * 3, 1.25, p.at[1] + Math.cos(p.heading) * 3);
  }

  /** Where the focused spot is on the canvas, in CSS pixels. */
  spot(): Spot | undefined {
    if (!this.focusAt) return undefined;
    return this.project(this.camera, this.focusAt, this.focusDoubt, this.size.x, this.size.y);
  }

  private project(cam: THREE.PerspectiveCamera, at: Vec3, doubt: number, w: number, hgt: number): Spot {
    const v = new THREE.Vector3(at[0], at[1], at[2]).project(cam);
    const edge = new THREE.Vector3(at[0], at[1], at[2]).add(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).multiplyScalar(doubt)).project(cam);
    const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * hgt;
    return { x, y, r: Math.abs((edge.x * 0.5 + 0.5) * w - x), visible: v.z < 1 && v.z > -1 };
  }

  /** A picture as a phone would have taken it, drawn from the model. For the demo house only, and labelled so. */
  renderPicture(place: Place, w = 640, hgt = 480): { url: string; spot: Spot } {
    const cam = new THREE.PerspectiveCamera(58, w / hgt, 0.1, 60);
    const mid = this.bounds.getCenter(new THREE.Vector3());
    const target = new THREE.Vector3(place.at[0], place.at[1], place.at[2]);
    const room = this.book?.house.rooms.find(r => r.id === place.roomId);
    const c = room ? centre(room) : [mid.x, mid.z] as [number, number];
    const from = new THREE.Vector3(c[0] - target.x, 0, c[1] - target.z);
    if (from.lengthSq() < 0.04) from.set(0.3, 0, 1);
    from.normalize().multiplyScalar(1.25);
    cam.position.set(target.x + from.x, Math.max(1.35, target.y + 0.75), target.z + from.z);
    cam.lookAt(target); cam.updateMatrixWorld();
    const hidden = this.scene.children.filter(o => o.userData.focus && o.visible);
    for (const o of hidden) o.visible = false;
    const person = this.personGroup.visible; this.personGroup.visible = false;
    this.scaleThings(true);
    const ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, hgt, false);
    this.renderer.setClearColor(0xdfe7ea, 1);
    this.renderer.render(this.scene, cam);
    const url = this.canvas.toDataURL('image/jpeg', 0.82);
    this.renderer.setClearColor(0x000000, 0);
    for (const o of hidden) o.visible = true; this.personGroup.visible = person;
    this.scaleThings(this.mode === 'eye');
    this.renderer.setPixelRatio(ratio); this.renderer.setSize(this.size.x, this.size.y, false);
    this.draw();
    return { url, spot: this.project(cam, place.at, place.doubt, w, hgt) };
  }

  // ---------- drawing ----------

  invalidate(): void { if (!this.pending) this.pending = requestAnimationFrame(() => { this.pending = 0; this.draw(); }); }

  private draw(): void {
    this.renderer.render(this.scene, this.camera);
    const v = new THREE.Vector3();
    for (const l of this.roomLabels) {
      v.copy(l.at).project(this.camera);
      const show = this.mode === 'orbit' && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      l.el.style.display = show ? '' : 'none';
      if (show) l.el.style.transform = `translate(-50%, -50%) translate(${((v.x * 0.5 + 0.5) * this.size.x).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * this.size.y).toFixed(1)}px)`;
    }
    this.onFrame?.();
  }

  resize(): void {
    const w = Math.max(1, this.host.clientWidth), hgt = Math.max(1, this.host.clientHeight);
    if (w === this.size.x && hgt === this.size.y) return;
    const wasNarrow = this.size.x < this.size.y;
    this.size.set(w, hgt);
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt; this.camera.updateProjectionMatrix();
    if (wasNarrow !== w < hgt && this.mode === 'orbit' && !this.focusAt) this.overview(false);
    this.draw();
  }

  private onKey(e: KeyboardEvent): void {
    if (this.mode !== 'orbit') return;
    const off = this.camera.position.clone().sub(this.controls.target); const sph = new THREE.Spherical().setFromVector3(off);
    if (e.key === 'ArrowLeft') sph.theta -= 0.15; else if (e.key === 'ArrowRight') sph.theta += 0.15;
    else if (e.key === 'ArrowUp') sph.phi = Math.max(0.15, sph.phi - 0.1); else if (e.key === 'ArrowDown') sph.phi = Math.min(Math.PI / 2 - 0.1, sph.phi + 0.1);
    else if (e.key === '+' || e.key === '=') sph.radius = Math.max(1.5, sph.radius * 0.85); else if (e.key === '-') sph.radius = Math.min(60, sph.radius * 1.18);
    else if (e.key === '0') { this.overview(true); e.preventDefault(); return; } else return;
    e.preventDefault();
    this.camera.position.copy(this.controls.target).add(off.setFromSpherical(sph)); this.controls.update(); this.invalidate();
  }

  private pick(e: PointerEvent): void {
    if (!this.onPick) return;
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster(); ray.params.Points = { threshold: 0.1 };
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    // Things are small: accept the nearest one within a hand's width of the ray.
    let best: string | undefined; let bestD = 0.22;
    for (const o of this.things.children) {
      const id = o.userData.thingId as string | undefined; if (!id) continue;
      const d = ray.ray.distanceToPoint(o.position);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best) this.onPick(best);
  }

  /**
   * One picture as a relief in the model (already in house coordinates), or none. The view goes to where the photo
   * was taken, a step back so that the whole picture is in sight, and looks where the photo looked.
   */
  setRelief(obj: THREE.Object3D | undefined, from?: Vec3, towards?: Vec3): void {
    for (const o of [...this.house.children]) if (o.userData.relief) {
      this.house.remove(o); const m = o as THREE.Mesh; m.geometry?.dispose();
      const mat = m.material as THREE.MeshBasicMaterial | undefined; mat?.map?.dispose(); mat?.dispose();
    }
    // The tall pin and its ring would stand through the middle of the photo: while a relief is shown they give way
    // to a small mark at the thing's place.
    for (const o of [...this.scene.children]) { if (o.userData.reliefMark) this.scene.remove(o); if (o.userData.focus) o.visible = !obj; }
    if (obj) {
      obj.userData.relief = true; this.house.add(obj);
      if (this.focusAt) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: ROSA }));
        dot.position.set(this.focusAt[0], this.focusAt[1] + 0.04, this.focusAt[2]); dot.userData.reliefMark = true; this.scene.add(dot);
      }
      if (from && towards) {
        if (this.mode !== 'orbit') this.setMode('orbit');
        const eye = new THREE.Vector3(from[0], from[1], from[2]), at = new THREE.Vector3(towards[0], towards[1], towards[2]);
        // The view's lens is longer than a phone's: from a step back it takes in the same picture.
        const back = at.clone().sub(eye); const step = Math.min(3.5, back.length() * (this.size.x < this.size.y ? 1.8 : 1.15)); back.normalize();
        this.moveCamera(eye.clone().addScaledVector(back, -step), at, true);
      }
    }
    this.invalidate();
  }

  /** Adds a loaded scan (mesh or points) to the model, already in house coordinates. */
  setScan(obj: THREE.Object3D | undefined): void {
    for (const o of [...this.house.children]) if (o.userData.scan) this.house.remove(o);
    if (obj) { obj.userData.scan = true; this.house.add(obj); this.bounds.union(new THREE.Box3().setFromObject(obj)); this.overview(true); }
    this.invalidate();
  }
}
