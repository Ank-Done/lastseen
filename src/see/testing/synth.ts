// Marks seen by a known camera, without rendering: true corners plus noise. For fast tests of the geometry.
import type { Lens, Pose, Vec3 } from '../../model'
import type { CodeHit } from '../codes'
import { apply, invert, project, qFromAxes, unit, cross, type P2 } from '../math'
import { markCorners } from '../pose'

export type Rng = { next(): number; gauss(): number; range(a: number, b: number): number; int(n: number): number }

/** Pose of a mark at `at` whose face looks along `face` and whose top points along `top` (made square to face). */
export function markPose(at: Vec3, face: Vec3, top: Vec3 = [0, 1, 0]): Pose {
  const z = unit(face)
  let x = cross(top, z)
  if (Math.hypot(...x) < 1e-6) x = cross([0, 0, -1], z)
  x = unit(x)
  const y = cross(z, x)
  return { pos: at, rot: qFromAxes(x, y) }
}

/** The hit a camera would get of a mark, or null when it is out of the picture, behind, or seen from the back. */
export function see(kind: 'anchor' | 'thing', id: string, mark: Pose, size: number, cam: Pose, lens: Lens, r: Rng, sigma = 0.3, k1 = 0): CodeHit | null {
  const inv = invert(cam)
  const corners: P2[] = []
  for (const c of markCorners(size)) {
    let uv = project(lens, apply(inv, apply(mark, c)))
    if (uv && k1) { const x = (uv[0] - lens.cx) / lens.fx, y = (uv[1] - lens.cy) / lens.fy, k = 1 + k1 * (x * x + y * y); uv = [lens.cx + lens.fx * x * k, lens.cy + lens.fy * y * k] }
    if (!uv || uv[0] < 2 || uv[1] < 2 || uv[0] > lens.width - 2 || uv[1] > lens.height - 2) return null
    corners.push([uv[0] + r.gauss() * sigma, uv[1] + r.gauss() * sigma])
  }
  // seen from the front: the corners run clockwise on screen
  let area = 0
  for (let i = 0; i < 4; i++) { const a = corners[i]!, b = corners[(i + 1) % 4]!; area += a[0] * b[1] - b[0] * a[1] }
  if (area <= 0) return null
  return { text: (kind === 'anchor' ? 'LS1A:' : 'LS1T:') + id, kind, id, corners: corners as [P2, P2, P2, P2], sharp: sigma }
}
