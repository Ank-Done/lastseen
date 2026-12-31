// Small models made by code, in the manner of the architect's model around them: few faces, flat colour, no
// textures. A thing is built at its true size, resting on y = 0 around its own middle; the view enlarges it so that
// keys can be told from a wallet when the whole house is on screen. Furniture is built on its footprint, with its
// top where the words expect it ("on the console").
import * as THREE from 'three';
import type { Furniture } from './world';

export type ThingKind =
  | 'keys' | 'wallet' | 'phone' | 'glasses' | 'remote' | 'charger' | 'scissors' | 'backpack' | 'umbrella' | 'container' | 'passport'
  | 'book' | 'bottle' | 'headphones' | 'watch' | 'laptop' | 'cup' | 'pen' | 'card' | 'tag';

const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Order matters: "phone charger" is a charger, "key card" a card, "headphones" are not a phone.
const WORDS: [ThingKind, RegExp][] = [
  ['charger', /charger|cargador|power bank|adapter|adaptador/],
  ['headphones', /headphone|earphone|earbud|audifono|auricular|headset/],
  ['card', /\bcard\b|tarjeta|credencial|licen[cs]/],
  ['keys', /\bkeys?\b|llave|llavero|keyring/],
  ['wallet', /wallet|cartera|billetera|purse|monedero/],
  ['passport', /passport|pasaporte/],
  ['phone', /phone|celular|\bcel\b|telefono|movil|mobile/],
  ['glasses', /glasses|lentes|anteojos|gafas|spectacles/],
  ['remote', /remote|control/],
  ['scissors', /scissors|tijeras/],
  ['backpack', /backpack|mochila|\bbag\b|bolsa|maleta|suitcase|rucksack/],
  ['umbrella', /umbrella|paraguas|sombrilla/],
  ['container', /lunch|tupper|topper|container|recipiente|\bbox\b|caja/],
  ['laptop', /laptop|notebook computer|computadora|tablet|\bipad\b|portatil/],
  ['book', /\bbook\b|libro|notebook|cuaderno|libreta|agenda|diary/],
  ['bottle', /bottle|botella|termo|thermos|flask/],
  ['watch', /watch|reloj|bracelet|pulsera/],
  ['cup', /\bcup\b|\bmug\b|taza|vaso/],
  ['pen', /\bpen\b|pencil|pluma|lapiz|boligrafo|marker|plumon/],
];
/** Which model a thing gets, from its names. A thing no name tells apart is shown as its label tag. */
export function kindOf(names: string[]): ThingKind {
  for (const n of names) { const t = fold(n); for (const [kind, re] of WORDS) if (re.test(t)) return kind; }
  return 'tag';
}

const STEEL = '#c3c8cf', BLACK = '#22252b', WHITE = '#f4f3ee', GOLD = '#d8b24a';

class Kit {
  readonly g = new THREE.Group();
  private mats = new Map<string, THREE.Material>();
  constructor(private readonly make: (colour: string, opacity: number) => THREE.Material) {}
  mat(colour: string, opacity = 1): THREE.Material {
    const key = `${colour}/${opacity}`; let m = this.mats.get(key);
    if (!m) { m = this.make(colour, opacity); this.mats.set(key, m); }
    return m;
  }
  private add(geo: THREE.BufferGeometry, colour: string, x: number, y: number, z: number, opacity = 1): THREE.Mesh {
    const m = new THREE.Mesh(geo, this.mat(colour, opacity));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; this.g.add(m);
    return m;
  }
  /** A box by its size and its middle. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, colour: string, opacity = 1): THREE.Mesh { return this.add(new THREE.BoxGeometry(w, h, d), colour, x, y, z, opacity); }
  /** An upright cylinder (or cone) by its radii, height and middle. */
  cyl(top: number, bottom: number, h: number, x: number, y: number, z: number, colour: string, sides = 10): THREE.Mesh { return this.add(new THREE.CylinderGeometry(top, bottom, h, sides), colour, x, y, z); }
  /** A ring lying flat. `arc` below a full turn leaves it open. */
  ring(radius: number, tube: number, x: number, y: number, z: number, colour: string, arc = Math.PI * 2): THREE.Mesh {
    const m = this.add(new THREE.TorusGeometry(radius, tube, 6, 14, arc), colour, x, y, z); m.rotation.x = Math.PI / 2; return m;
  }
  ball(r: number, x: number, y: number, z: number, colour: string): THREE.Mesh { return this.add(new THREE.IcosahedronGeometry(r, 1), colour, x, y, z); }
}

const thingKit = (): Kit => new Kit((colour, opacity) => new THREE.MeshStandardMaterial({ color: colour, roughness: 0.55, metalness: 0.05, flatShading: true, transparent: opacity < 1, opacity }));
const shade = (colour: string, by: number): string => '#' + new THREE.Color(colour).offsetHSL(0, 0, by).getHexString();

const builders: Record<ThingKind, (k: Kit, c: string) => void> = {
  keys(k, c) {
    k.ring(0.014, 0.0022, 0, 0.003, 0, STEEL);
    const key = (turn: number, len: number): void => {
      const g = new THREE.Group();
      const bow = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.003, 8), k.mat(c)); bow.position.set(0.024, 0, 0);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(len, 0.0026, 0.007), k.mat(c)); blade.position.set(0.034 + len / 2, 0, 0);
      g.add(bow, blade);
      for (let i = 0; i < 3; i++) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.0026, 0.004), k.mat(c)); t.position.set(0.045 + i * 0.009, 0, 0.005); g.add(t); }
      for (const m of g.children) (m as THREE.Mesh).castShadow = true;
      g.rotation.y = turn; g.position.y = 0.003 + Math.abs(turn) * 0.002; k.g.add(g);
    };
    key(0.5, 0.034); key(-0.35, 0.028);
    // The fob that every bunch of keys has: it is what the eye finds first.
    k.box(0.03, 0.007, 0.022, -0.028, 0.0035, 0.004, '#c8463c').rotation.y = 0.3;
  },
  wallet(k, c) {
    k.box(0.11, 0.011, 0.09, 0, 0.0055, 0, c);
    k.box(0.11, 0.011, 0.088, 0.002, 0.0165, 0.001, shade(c, 0.05)).rotation.y = 0.05;
    k.box(0.07, 0.002, 0.004, 0.012, 0.012, -0.046, WHITE);       // the edge of a note
    k.box(0.012, 0.004, 0.02, 0.05, 0.022, 0, GOLD);               // the clasp
  },
  phone(k, c) {
    k.box(0.074, 0.009, 0.152, 0, 0.0045, 0, c);
    k.box(0.066, 0.001, 0.142, 0, 0.0095, 0, '#3b4d7a');           // the glass
    k.box(0.02, 0.0012, 0.05, 0.012, 0.0102, -0.02, '#8fb7e8');    // a reflection, so that it reads as a screen
    k.cyl(0.007, 0.007, 0.003, -0.022, 0.0005, -0.058, BLACK, 8);
  },
  glasses(k, c) {
    for (const s of [-1, 1]) {
      const rim = k.ring(0.022, 0.003, s * 0.03, 0.026, 0, c); rim.rotation.x = 0;                 // upright
      k.box(0.003, 0.004, 0.13, s * 0.054, 0.03, -0.065, c);                                        // temple
      k.box(0.003, 0.016, 0.004, s * 0.054, 0.022, -0.128, c);                                      // its tip, bent down
      const glass = k.cyl(0.02, 0.02, 0.001, s * 0.03, 0.026, 0, '#cfe6f5', 12); glass.rotation.x = Math.PI / 2;
    }
    k.box(0.018, 0.003, 0.003, 0, 0.032, 0, c);
  },
  remote(k, c) {
    k.box(0.046, 0.018, 0.172, 0, 0.009, 0, c);
    k.cyl(0.005, 0.005, 0.003, -0.012, 0.019, -0.068, '#d6362b', 8);
    k.ring(0.011, 0.0025, 0, 0.019, -0.03, '#9aa0a8');
    for (let r = 0; r < 4; r++) for (let col = -1; col <= 1; col++) k.box(0.008, 0.002, 0.008, col * 0.012, 0.019, 0.004 + r * 0.017, '#9aa0a8');
  },
  charger(k, c) {
    k.box(0.042, 0.042, 0.026, 0, 0.021, 0, c);
    for (const s of [-1, 1]) k.box(0.002, 0.012, 0.006, s * 0.007, 0.05, 0, STEEL);
    const path = new THREE.CatmullRomCurve3([[0, 0.004, 0.013], [0.01, 0.004, 0.05], [0.06, 0.004, 0.06], [0.08, 0.004, 0.02], [0.05, 0.004, -0.03], [0.09, 0.004, -0.06]].map(p => new THREE.Vector3(p[0], p[1], p[2])));
    const cable = new THREE.Mesh(new THREE.TubeGeometry(path, 24, 0.0028, 5), k.mat(shade(c, -0.08))); cable.castShadow = true; k.g.add(cable);
    k.box(0.008, 0.005, 0.016, 0.092, 0.004, -0.066, shade(c, -0.25));
  },
  scissors(k, c) {
    for (const s of [-1, 1]) {
      const half = new THREE.Group();
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.002, 0.1), k.mat(STEEL)); blade.position.set(0, 0, 0.05);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.02, 4), k.mat(STEEL)); tip.rotation.x = Math.PI / 2; tip.position.set(0, 0, 0.108);
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.004, 6, 12), k.mat(c)); loop.rotation.x = Math.PI / 2; loop.position.set(s * 0.02, 0, -0.047);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.004, 0.034), k.mat(c)); arm.position.set(s * 0.008, 0, -0.016);
      half.add(blade, tip, loop, arm); for (const m of half.children) (m as THREE.Mesh).castShadow = true;
      half.rotation.y = s * 0.3; half.position.y = 0.003 + (s > 0 ? 0.002 : 0); k.g.add(half);
    }
    k.cyl(0.004, 0.004, 0.007, 0, 0.004, 0, BLACK, 8);
  },
  backpack(k, c) {
    k.box(0.3, 0.34, 0.15, 0, 0.17, 0, c);
    const top = k.cyl(0.15, 0.15, 0.15, 0, 0.34, 0, c, 12); top.rotation.x = Math.PI / 2; top.scale.set(1, 1, 0.55);
    k.box(0.22, 0.17, 0.05, 0, 0.12, 0.095, shade(c, 0.08));       // the front pocket
    k.box(0.2, 0.008, 0.01, 0, 0.21, 0.122, GOLD);                 // its zip
    for (const s of [-1, 1]) k.box(0.045, 0.36, 0.02, s * 0.085, 0.2, -0.085, shade(c, -0.1));
    const handle = k.ring(0.035, 0.008, 0, 0.42, -0.03, shade(c, -0.1), Math.PI); handle.rotation.x = 0;
  },
  umbrella(k, c) {
    // Closed, lying on its side.
    const canopy = k.cyl(0.012, 0.04, 0.56, 0.05, 0.04, 0, c, 8); canopy.rotation.z = Math.PI / 2;
    const tip = k.cyl(0.004, 0.004, 0.07, 0.36, 0.04, 0, STEEL, 6); tip.rotation.z = Math.PI / 2;
    const shaft = k.cyl(0.006, 0.006, 0.1, -0.28, 0.04, 0, BLACK, 6); shaft.rotation.z = Math.PI / 2;
    k.ring(0.035, 0.009, -0.33, 0.04, 0.035, '#7a4a25', Math.PI).rotation.z = Math.PI / 2;
    k.box(0.02, 0.085, 0.085, -0.02, 0.04, 0, shade(c, -0.12));   // the strap around it
  },
  container(k, c) {
    k.box(0.19, 0.06, 0.13, 0, 0.03, 0, shade(c, 0.22), 0.72);
    k.box(0.2, 0.014, 0.14, 0, 0.067, 0, c);
    for (const s of [-1, 1]) k.box(0.012, 0.03, 0.05, s * 0.104, 0.055, 0, shade(c, -0.12));
    k.box(0.1, 0.02, 0.07, 0, 0.022, 0, '#f1c66a');                // what is inside shows through
  },
  passport(k, c) {
    k.box(0.088, 0.006, 0.125, 0, 0.003, 0, c);
    k.box(0.084, 0.004, 0.121, 0.002, 0.003, 0, WHITE);
    k.box(0.088, 0.0012, 0.125, 0, 0.0066, 0, c);
    k.cyl(0.017, 0.017, 0.001, 0, 0.0076, 0.004, GOLD, 12);
    k.box(0.05, 0.001, 0.006, 0, 0.0076, -0.04, GOLD); k.box(0.036, 0.001, 0.004, 0, 0.0076, 0.042, GOLD);
  },
  book(k, c) {
    k.box(0.15, 0.03, 0.21, 0, 0.015, 0, c);
    k.box(0.146, 0.024, 0.204, 0.004, 0.015, 0, WHITE);
    k.box(0.15, 0.003, 0.21, 0, 0.0315, 0, c); k.box(0.08, 0.001, 0.02, 0, 0.0335, -0.05, GOLD);
  },
  bottle(k, c) {
    k.cyl(0.035, 0.035, 0.17, 0, 0.085, 0, c, 12); k.cyl(0.016, 0.035, 0.03, 0, 0.185, 0, c, 12);
    k.cyl(0.018, 0.018, 0.025, 0, 0.212, 0, BLACK, 10);
  },
  headphones(k, c) {
    const band = k.ring(0.08, 0.008, 0, 0.085, 0, c, Math.PI); band.rotation.x = 0;
    for (const s of [-1, 1]) { const cup = k.cyl(0.036, 0.036, 0.03, s * 0.08, 0.05, 0, shade(c, -0.1), 12); cup.rotation.z = Math.PI / 2; }
  },
  watch(k, c) {
    k.box(0.022, 0.004, 0.2, 0, 0.002, 0, c);
    k.cyl(0.021, 0.021, 0.01, 0, 0.007, 0, STEEL, 12); k.cyl(0.017, 0.017, 0.002, 0, 0.0125, 0, WHITE, 12);
    k.box(0.002, 0.001, 0.012, 0, 0.014, -0.005, BLACK);
  },
  laptop(k, c) {
    k.box(0.32, 0.014, 0.22, 0, 0.007, 0, c);
    k.box(0.27, 0.001, 0.1, 0, 0.0145, -0.03, shade(c, -0.18));
    const lid = k.box(0.32, 0.2, 0.008, 0, 0.11, -0.13, c); lid.rotation.x = -0.28;
    const screen = k.box(0.29, 0.17, 0.002, 0, 0.11, -0.124, '#3b4d7a'); screen.rotation.x = -0.28;
  },
  cup(k, c) {
    k.cyl(0.04, 0.034, 0.09, 0, 0.045, 0, c, 12); k.cyl(0.034, 0.034, 0.002, 0, 0.089, 0, '#5a3a22', 12);
    k.ring(0.024, 0.006, 0.04, 0.045, 0, c, Math.PI).rotation.set(0, 0, -Math.PI / 2);
  },
  pen(k, c) {
    const body = k.cyl(0.005, 0.005, 0.12, 0, 0.005, 0, c, 8); body.rotation.x = Math.PI / 2;
    const tip = k.cyl(0.0008, 0.005, 0.016, 0, 0.005, 0.068, STEEL, 8); tip.rotation.x = Math.PI / 2;
    k.box(0.003, 0.002, 0.04, 0, 0.011, -0.035, STEEL);
  },
  card(k, c) {
    k.box(0.086, 0.002, 0.054, 0, 0.001, 0, c);
    k.box(0.086, 0.0004, 0.01, 0, 0.0022, -0.014, BLACK); k.box(0.014, 0.0004, 0.011, -0.024, 0.0022, 0.006, GOLD);
  },
  tag(k, c) {
    // The label that is stuck on the thing, as a luggage tag: no name told us more.
    const shape = new THREE.Shape([[-0.04, -0.025], [0.025, -0.025], [0.045, 0], [0.025, 0.025], [-0.04, 0.025]].map(p => new THREE.Vector2(p[0], p[1])));
    const hole = new THREE.Path(); hole.absarc(0.027, 0, 0.006, 0, Math.PI * 2, true); shape.holes.push(hole);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.004, bevelEnabled: false }); geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, k.mat(c)); m.castShadow = true; k.g.add(m);
    k.box(0.022, 0.0006, 0.022, -0.016, 0.0044, 0, WHITE); k.box(0.012, 0.0008, 0.012, -0.016, 0.0046, 0, BLACK);   // the little code on it
    k.ring(0.02, 0.0016, 0.046, 0.003, 0.004, WHITE);
  },
};

export interface ThingModel { object: THREE.Group; /** Its largest side at true size, metres. */ size: number; kind: ThingKind }

/** The model of one thing, at true size. */
export function thingModel(names: string[], colour: string): ThingModel {
  const kind = kindOf(names); const k = thingKit();
  builders[kind](k, colour);
  const box = new THREE.Box3().setFromObject(k.g); const span = box.getSize(new THREE.Vector3());
  return { object: k.g, size: Math.max(span.x, span.y, span.z), kind };
}

/** How much a thing is enlarged: to about a forearm when the house is seen from above, hardly at all at eye height. */
export const shownScale = (size: number, eye: boolean): number => {
  const overview = Math.max(1.15, Math.min(5.5, 0.46 / Math.max(size, 0.01)));
  return eye ? Math.min(overview, 1.5) : overview;
};

// ---------------------------------------------------------------- furniture

export type FurnitureShape = NonNullable<Furniture['shape']>;

/** One piece of furniture on its footprint. `towards` is the middle of its room: backs go to the wall, fronts face the room. */
export function furnitureModel(f: Furniture, towards: [number, number] | undefined): THREE.Group {
  const k = new Kit(colour => new THREE.MeshLambertMaterial({ color: colour }));
  const wx = f.max[0] - f.min[0], wz = f.max[2] - f.min[2], top = f.max[1], base = f.min[1];
  const cx = (f.min[0] + f.max[0]) / 2, cz = (f.min[2] + f.max[2]) / 2;
  const shape = f.shape ?? 'box'; const c = f.colour;
  // Local frame: W along x (the long side), D along z, the front at +z. A bed is the other way round: its length
  // runs along z and its foot is the front.
  const longX = wx >= wz; const bed = shape === 'bed';
  const W = bed ? Math.min(wx, wz) : Math.max(wx, wz), D = bed ? Math.max(wx, wz) : Math.min(wx, wz);
  const frontAlongX = bed ? longX : !longX;
  let sign = 1;
  if (towards) sign = (frontAlongX ? towards[0] - cx : towards[1] - cz) >= 0 ? 1 : -1;
  k.g.rotation.y = frontAlongX ? sign * Math.PI / 2 : sign > 0 ? 0 : Math.PI;
  k.g.position.set(cx, base, cz);
  const H = top - base; const dark = shade(c, -0.12), light = shade(c, 0.1);
  const legs = (inset: number, h: number, t = 0.05, col = dark): void => { for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(t, h, t, sx * (W / 2 - inset), h / 2, sz * (D / 2 - inset), col); };

  if (shape === 'plant') {
    k.cyl(W / 2, W / 2.6, H, 0, H / 2, 0, c, 14);
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(W * 0.75, 1), new THREE.MeshLambertMaterial({ color: 0x3c8f5a, flatShading: true }));
    leaf.position.set(0, H + W * 0.55, 0); leaf.castShadow = true; k.g.add(leaf);
  } else if (shape === 'table') {
    k.box(W, 0.045, D, 0, H - 0.0225, 0, c); legs(0.07, H - 0.045);
    if (H > 0.6) k.box(W - 0.14, 0.07, D - 0.14, 0, H - 0.08, 0, dark);   // the apron under a dining table
  } else if (shape === 'console') {
    // A hall console: a top, two drawers under it, slim legs and a shelf near the floor. The bowl is where keys go.
    k.box(W, 0.04, D, 0, H - 0.02, 0, c); k.box(W - 0.06, 0.16, D - 0.04, 0, H - 0.12, 0, dark);
    for (const sx of [-1, 1]) { k.box(W / 2 - 0.08, 0.11, 0.012, sx * W / 4, H - 0.12, D / 2 - 0.016, light); k.cyl(0.014, 0.014, 0.02, sx * W / 4, H - 0.12, D / 2, GOLD, 8).rotation.x = Math.PI / 2; }
    legs(0.05, H - 0.2, 0.04); k.box(W - 0.1, 0.025, D - 0.08, 0, 0.16, 0, c);
    k.cyl(0.085, 0.05, 0.04, W / 2 - 0.16, H + 0.02, 0, '#e7e1d2', 12);
  } else if (shape === 'tv') {
    // A low cabinet with the television standing on it, its screen to the room.
    k.box(W, H - 0.06, D, 0, (H - 0.06) / 2 + 0.06, 0, c); for (const sx of [-1, 1]) k.box(0.05, 0.06, D - 0.06, sx * (W / 2 - 0.08), 0.03, 0, BLACK);
    for (const sx of [-1, 0, 1]) k.box(W / 3 - 0.04, H - 0.14, 0.012, sx * W / 3, H / 2 + 0.03, D / 2, shade(c, 0.07));
    const sw = Math.min(W * 0.78, 1.25), sh = sw * 0.58;
    k.box(sw * 0.34, 0.02, D * 0.55, 0, H + 0.01, 0, BLACK); k.box(0.06, 0.07, 0.03, 0, H + 0.045, 0, BLACK);
    k.box(sw, sh, 0.035, 0, H + 0.07 + sh / 2, 0, BLACK); k.box(sw - 0.04, sh - 0.04, 0.004, 0, H + 0.07 + sh / 2, 0.019, '#2f3f63');
    k.box(sw * 0.3, sh * 0.5, 0.002, -sw * 0.2, H + 0.1 + sh / 2, 0.022, '#51679a');
  } else if (shape === 'sink') {
    // The concrete washing sink of a patio: a deep tank for water beside a sloped, ribbed washboard.
    const tank = W * 0.46, wall = 0.05; const x0 = -W / 2 + tank / 2;
    k.box(W, H - 0.3, D, 0, (H - 0.3) / 2, 0, dark);
    for (const sz of [-1, 1]) k.box(tank, 0.3, wall, x0, H - 0.15, sz * (D / 2 - wall / 2), c);
    for (const sx of [-1, 1]) k.box(wall, 0.3, D, x0 + sx * (tank / 2 - wall / 2), H - 0.15, 0, c);
    k.box(tank - 2 * wall, 0.02, D - 2 * wall, x0, H - 0.07, 0, '#6fb3cf', 0.85);
    const board = k.box(W - tank, 0.06, D, W / 2 - (W - tank) / 2, H - 0.1, 0, c); board.rotation.x = 0.16;
    for (let i = 0; i < 6; i++) { const dz = (i - 2.5) * (D - 0.14) / 6; const rib = k.box(W - tank - 0.08, 0.016, 0.02, W / 2 - (W - tank) / 2, H - 0.062 - dz * Math.sin(0.16), dz * Math.cos(0.16), light); rib.rotation.x = 0.16; }
    k.cyl(0.012, 0.012, 0.16, x0, H + 0.08, -D / 2 + 0.03, STEEL, 8); k.box(0.02, 0.02, 0.1, x0, H + 0.15, -D / 2 + 0.07, STEEL);
  } else if (shape === 'sofa') {
    const seat = Math.min(H, 0.45);
    k.box(W, seat * 0.55, D, 0, seat * 0.275, 0, dark);
    k.box(W, seat + 0.4, 0.2, 0, (seat + 0.4) / 2, -D / 2 + 0.1, c);
    for (const sx of [-1, 1]) k.box(0.18, seat + 0.16, D, sx * (W / 2 - 0.09), (seat + 0.16) / 2, 0, c);
    const n = W > 1.7 ? 3 : 2, cw = (W - 0.36) / n;
    for (let i = 0; i < n; i++) {
      const x = -W / 2 + 0.18 + cw * (i + 0.5);
      k.box(cw - 0.03, seat * 0.45, D - 0.24, x, seat * 0.775, 0.1, light);
      k.box(cw - 0.05, 0.34, 0.12, x, seat + 0.2, -D / 2 + 0.26, light).rotation.x = -0.14;
    }
  } else if (bed) {
    k.box(W, H * 0.45, D, 0, H * 0.225 + 0.06, 0, dark); legs(0.06, 0.08, 0.07, BLACK);
    k.box(W - 0.04, H * 0.4, D - 0.06, 0, H * 0.75, 0.01, WHITE);
    k.box(W, H + 0.45, 0.07, 0, (H + 0.45) / 2, -D / 2 + 0.035, shade(c, -0.22));
    k.box(W + 0.02, 0.07, D * 0.62, 0, H + 0.015, D * 0.19 - 0.01, c);              // the blanket
    k.box(W + 0.02, 0.075, 0.16, 0, H + 0.02, -D * 0.12, light);                   // turned down
    const two = W > 1.3; for (const sx of two ? [-1, 1] : [0]) k.box(two ? W / 2 - 0.14 : W - 0.3, 0.1, 0.36, sx * W / 4, H + 0.03, -D / 2 + 0.3, WHITE);
  } else if (shape === 'shelf') {
    const boards = Math.max(2, Math.round(H / 0.4));
    for (let i = 0; i <= boards; i++) k.box(W, 0.035, D, 0, Math.max(0.02, (H * i) / boards), 0, c);
    for (const sx of [-1, 1]) k.box(0.03, H, D, sx * (W / 2 - 0.015), H / 2, 0, c);
    k.box(W, H, 0.015, 0, H / 2, -D / 2 + 0.0075, dark);
    // Books, so that it reads as a bookshelf and not as a ladder.
    const spines = ['#b5532d', '#1f6fb5', '#e7e1d2', '#2d7d5a', '#d98e04', '#6b3fa0'];
    for (let b = 0; b < boards; b++) {
      let x = -W / 2 + 0.06; let i = b * 2; const gap = H / boards;
      while (x < W / 2 - 0.1 - (b % 2) * 0.22) { const t = 0.035 + ((i * 7) % 4) * 0.008, hh = gap * (0.55 + ((i * 5) % 4) * 0.08); k.box(t, hh, D * 0.7, x + t / 2, (H * b) / boards + 0.02 + hh / 2, 0, spines[i % spines.length] as string); x += t + 0.004; i++; }
    }
  } else if (shape === 'fridge') {
    k.box(W, H, D, 0, H / 2, 0, c); k.box(W + 0.004, 0.012, D + 0.004, 0, H * 0.66, 0, dark);
    for (const y of [H * 0.82, H * 0.45]) k.box(0.025, 0.24, 0.03, -W / 2 + 0.08, y, D / 2 + 0.015, STEEL);
  } else if (shape === 'counter') {
    k.box(W, H - 0.04, D - 0.03, 0, (H - 0.04) / 2, -0.015, c); k.box(W + 0.02, 0.04, D + 0.02, 0, H - 0.02, 0, '#8b8f94');
    const doors = Math.max(2, Math.round(W / 0.6));
    for (let i = 0; i < doors; i++) { const x = -W / 2 + (W / doors) * (i + 0.5); k.box(W / doors - 0.03, H - 0.2, 0.012, x, (H - 0.04) / 2 - 0.02, D / 2 - 0.03, light); k.box(0.1, 0.014, 0.02, x, H - 0.17, D / 2 - 0.018, STEEL); }
    // A hob and a basin, so that it reads as a kitchen.
    k.box(0.56, 0.012, D * 0.7, -W / 2 + 0.5, H + 0.004, 0, BLACK);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.ring(0.065, 0.012, -W / 2 + 0.5 + sx * 0.14, H + 0.014, sz * D * 0.17, '#5d6168');
    k.box(0.5, 0.012, D * 0.62, W / 2 - 0.4, H + 0.002, 0, STEEL); k.box(0.42, 0.01, D * 0.5, W / 2 - 0.4, H + 0.006, 0, '#7d8389');
    k.cyl(0.012, 0.012, 0.2, W / 2 - 0.4, H + 0.1, -D * 0.36, STEEL, 8); k.box(0.02, 0.02, 0.13, W / 2 - 0.4, H + 0.2, -D * 0.36 + 0.06, STEEL);
  } else if (shape === 'drawers') {
    k.box(W, H - 0.05, D, 0, (H - 0.05) / 2 + 0.05, 0, c); legs(0.04, 0.05, 0.05, BLACK);
    const n = Math.max(1, Math.round((H - 0.1) / 0.24));
    for (let i = 0; i < n; i++) { const y = 0.09 + ((H - 0.12) / n) * (i + 0.5); k.box(W - 0.06, (H - 0.12) / n - 0.025, 0.012, 0, y, D / 2, light); k.cyl(0.013, 0.013, 0.02, 0, y, D / 2 + 0.012, GOLD, 8).rotation.x = Math.PI / 2; }
  } else if (shape === 'bench') {
    for (let i = 0; i < 3; i++) k.box(W, 0.035, D / 3 - 0.012, 0, H - 0.0175, (i - 1) * (D / 3), c);
    for (const sx of [-1, 1]) { k.box(0.05, H - 0.035, D - 0.04, sx * (W / 2 - 0.1), (H - 0.035) / 2, 0, dark); }
  } else if (shape === 'rack') {
    for (const sx of [-1, 1]) k.box(0.03, H, D, sx * (W / 2 - 0.015), H / 2, 0, c);
    for (const y of [0.08, H / 2, H - 0.015]) k.box(W, 0.025, D, 0, y, 0, c);
    const shoes = ['#22252b', '#c8463c', '#e7e1d2', '#28457a'];
    for (let i = 0; i < 4; i++) for (const y of [0.1, H / 2 + 0.02]) k.box(0.085, 0.07, D * 0.7, -W / 2 + 0.12 + i * ((W - 0.24) / 3), y + 0.03, 0, shoes[(i + (y > 0.2 ? 1 : 0)) % shoes.length] as string);
  } else if (shape === 'basin') {
    k.box(W * 0.5, H - 0.16, D * 0.5, 0, (H - 0.16) / 2, -D * 0.15, shade(c, -0.08));
    k.box(W, 0.16, D, 0, H - 0.08, 0, c); k.box(W - 0.14, 0.01, D - 0.16, 0, H + 0.001, 0.02, '#a9cfe0');
    k.cyl(0.012, 0.012, 0.12, 0, H + 0.06, -D / 2 + 0.05, STEEL, 8);
  } else if (shape === 'toilet') {
    k.box(W * 0.9, H + 0.36, D * 0.3, 0, (H + 0.36) / 2, -D / 2 + D * 0.15, c);
    const bowl = k.cyl(W * 0.42, W * 0.3, H, 0, H / 2, D * 0.12, c, 12); bowl.scale.z = 1.25;
    const lid = k.cyl(W * 0.43, W * 0.43, 0.03, 0, H + 0.015, D * 0.12, shade(c, -0.06), 12); lid.scale.z = 1.25;
  } else k.box(W, H, D, 0, H / 2, 0, c);
  return k.g;
}
