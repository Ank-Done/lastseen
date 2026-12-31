// A scan file of the house (from a phone's scanner app): shown as points in the model, lined up by hand, and
// kept with the house so that it is there again on the next visit and on the devices of the circle.
import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from 'three';
import type { Pose } from '../model';
import { scanFile } from './own';
import { loadSee } from './ports';
import type { Cloud } from './ports';
import type { HouseView } from './view3d';

/** How the points sit in the house: a size, a turn about the upright axis (degrees) and a move on the floor. */
export interface Fit { scale: number; turn: number; x: number; z: number }

export const poseOf = (f: Fit): Pose => { const a = (f.turn * Math.PI) / 360; return { pos: [f.x, 0, f.z], rot: [0, Math.sin(a), 0, Math.cos(a)] }; };
export const fitOf = (pose: Pose, scale: number): Fit => ({ scale, turn: Math.round((2 * Math.atan2(pose.rot[1], pose.rot[3]) * 180) / Math.PI * 10) / 10, x: pose.pos[0], z: pose.pos[2] });

export function pointsOf(cloud: Cloud): Points {
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(cloud.positions, 3));
  g.setAttribute('color', new BufferAttribute(cloud.colours, 3, true));
  return new Points(g, new PointsMaterial({ size: 0.02, vertexColors: true }));
}
export function place(pts: Points, f: Fit): void { pts.scale.setScalar(f.scale > 0 ? f.scale : 1); pts.rotation.y = (f.turn * Math.PI) / 180; pts.position.set(f.x, 0, f.z); }

let shown: { id: string; pts: Points } | undefined;
/** Puts the scan that is kept with the open house into the model. Answers how it is fitted, or undefined when there is none. */
export async function showStoredScan(view: HouseView): Promise<{ pts: Points; fit: Fit } | undefined> {
  const kept = await scanFile(); if (!kept) { shown = undefined; return undefined; }
  const fit = fitOf(kept.pose, kept.scale);
  if (shown?.id !== kept.id) {
    const see = await loadSee(); const bytes = await kept.bytes(); if (!see || !bytes) return undefined;
    try { shown = { id: kept.id, pts: pointsOf(see.loadScan(bytes, kept.kind, 250000)) }; } catch (e) { console.warn('the kept scan could not be read', e); return undefined; }
  }
  place(shown.pts, fit); view.setScan(shown.pts);
  return { pts: shown.pts, fit };
}
/** A scan that was just loaded from a file becomes the one that is shown. */
export function showFresh(view: HouseView, pts: Points): void { shown = undefined; view.setScan(pts); }
