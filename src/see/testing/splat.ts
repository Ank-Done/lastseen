// A picture of a cloud of points from any camera, so that a person can look at what the depth made. Tests only.
import type { Lens, Pose } from '../../model'
import type { Cloud } from '../depth'
import type { Picture } from '../codes'
import { apply, invert, project } from '../math'

export function splat(cloud: Cloud, cam: Pose, lens: Lens, dot = 2): Picture {
  const { width: w, height: h } = lens
  const data = new Uint8ClampedArray(w * h * 4), z = new Float32Array(w * h).fill(Infinity)
  for (let i = 0; i < w * h; i++) { data[i * 4] = 24; data[i * 4 + 1] = 24; data[i * 4 + 2] = 30; data[i * 4 + 3] = 255 }
  const inv = invert(cam)
  for (let i = 0; i < cloud.count; i++) {
    const pc = apply(inv, [cloud.positions[i * 3]!, cloud.positions[i * 3 + 1]!, cloud.positions[i * 3 + 2]!])
    const uv = project(lens, pc)
    if (!uv) continue
    const d = -pc[2], x0 = Math.floor(uv[0]), y0 = Math.floor(uv[1])
    const size = Math.max(1, Math.min(6, Math.round(dot * 2.5 / d)))
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
      const x = x0 + dx, y = y0 + dy
      if (x < 0 || y < 0 || x >= w || y >= h || z[y * w + x]! <= d) continue
      z[y * w + x] = d
      const o = (y * w + x) * 4
      data[o] = cloud.colours[i * 3]!; data[o + 1] = cloud.colours[i * 3 + 1]!; data[o + 2] = cloud.colours[i * 3 + 2]!
    }
  }
  return { width: w, height: h, data }
}
