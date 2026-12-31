/// <reference types="node" />
// The real depth model, run in Node on wasm. Slow and needs the model file, so it runs only when asked:
//   SEE_MODEL=<folder with the .onnx files> SEE_PHOTOS=<folder with .ppm> SEE_OUT=<folder> npx vitest run src/see/depth-model.test.ts
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import type { Pose } from '../model'
import type { CodeHit } from './codes'
import { depthToCloud, fuseClouds, ortDepthSession, runDepthModel, scaleDepth, type Cloud, type DepthMap, type OrtLike } from './depth'
import { lensGuess } from './lens'
import { qexp, rng } from './math'
import { lookAt, phoneLens, render, room } from './testing/render'
import { loadPpm, note, savePpm } from './testing/ppm'
import { splat } from './testing/splat'
import { markPose, see } from './testing/synth'

const MODELS = process.env.SEE_MODEL, PHOTOS = process.env.SEE_PHOTOS, OUT = process.env.SEE_OUT
const mb = () => Math.round(process.memoryUsage().rss / 1048576)

describe.runIf(MODELS)('the depth model, for real', () => {
  it('runs on wasm, gets its unit from marks, and makes a cloud', async () => {
    const ort = await import('onnxruntime-web') as unknown as OrtLike & { env: { wasm: { numThreads: number } } }
    const W = 640, H = 480, lens = phoneLens(W, H)
    const scene = room({ width: 4, depth: 5, height: 2.5, seed: 3 })
    const marks: { id: string; pose: Pose }[] = [{ id: 'near', pose: markPose([2.0, 0.742, 2.75], [0, 1, 0], [0, 0, -1]) }, { id: 'far', pose: markPose([2.9, 1.5, 0.002], [0, 0, 1]) }]
    const sizes = { near: 0.16, far: 0.16 }
    const cams = [lookAt([2.6, 1.5, 4.2], [1.8, 0.6, 1.0]), lookAt([1.6, 1.5, 4.3], [2.2, 0.7, 1.0]), lookAt([2.1, 1.6, 4.5], [2.4, 0.7, 0.6])]
    const shots = cams.map((cam, i) => {
      const s = render(scene, cam, lens, { seed: i, rays: 2, blur: 0.6, noise: 1.5 }), r = rng(i)
      const hits = marks.map(m => see('anchor', m.id, m.pose, 0.16, cam, lens, r, 0.15)).filter((h): h is CodeHit => !!h)
      return { cam, ...s, hits }
    })
    const variants = ['model_quantized', 'model_q4f16', 'model'].filter(v => existsSync(`${MODELS}/${v}.onnx`))
    for (const threads of [1, 4]) for (const v of variants) {
      if (threads === 4 && v !== 'model_quantized') continue
      ort.env.wasm.numThreads = threads
      const before = mb(), t0 = Date.now()
      const session = await ortDepthSession(ort, `${MODELS}/${v}.onnx`)
      const loaded = Date.now() - t0
      const clouds: Cloud[] = [], times: number[] = [], rel: number[] = []
      let firstMap: DepthMap | undefined, peak = mb()
      for (const s of shots) {
        const t1 = Date.now()
        const map = await runDepthModel(s.picture, session)
        times.push(Date.now() - t1); peak = Math.max(peak, mb())
        firstMap ??= map
        const scaled = scaleDepth(map, s.hits, lens, sizes)
        if (!scaled) { note(`${v}: no unit (marks seen: ${s.hits.length})`); continue }
        // against the true depth of the renderer
        const sx = scaled.width / W, sy = scaled.height / H
        for (let y = 4; y < H; y += 7) for (let x = 4; x < W; x += 7) {
          const zt = s.depth[y * W + x]!, ze = scaled.z[Math.floor(y * sy) * scaled.width + Math.floor(x * sx)]!
          if (zt > 0 && ze > 0) rel.push(Math.abs(ze / zt - 1))
        }
        clouds.push(depthToCloud(s.picture, scaled, lens, s.cam, 2))
      }
      rel.sort((a, b) => a - b)
      const warm = times.slice(1)
      note(`${v}, ${threads} thread${threads > 1 ? 's' : ''}: load ${loaded} ms, first run ${times[0]} ms, then ${Math.round(warm.reduce((a, b) => a + b, 0) / Math.max(1, warm.length))} ms a picture (${firstMap?.width} x ${firstMap?.height}); memory ${before} MB before, ${peak} MB at most; rendered room: depth off by ${(rel[rel.length >> 1]! * 100).toFixed(1)} % (median), ${(rel[Math.floor(rel.length * 0.9)]! * 100).toFixed(1)} % (9 of 10)`)
      if (OUT && threads === 1 && clouds.length) {
        const fused = fuseClouds(clouds, 0.03)
        const view = lookAt([0.7, 2.2, 4.6], [2.4, 0.6, 1.2])
        savePpm(`${OUT}/cloud-${v}.ppm`, splat(fused, view, phoneLens(800, 600)))
        if (v === variants[0]) {
          savePpm(`${OUT}/cloud-photo.ppm`, shots[0]!.picture)
          // the same view made from the true depth, for comparison
          const truth = shots.map(s => depthToCloud(s.picture, { width: W, height: H, z: s.depth, doubt: 0, from: 'two-depths' }, lens, s.cam, 2))
          savePpm(`${OUT}/cloud-truth.ppm`, splat(fuseClouds(truth, 0.03), view, phoneLens(800, 600)))
        }
        note(`${v}: fused cloud of ${fused.count} points from ${clouds.length} views`)
      }
      expect(rel.length).toBeGreaterThan(100)
    }
  }, 580000)

  it.runIf(PHOTOS)('makes sense of real photographs', async () => {
    const ort = await import('onnxruntime-web') as unknown as OrtLike & { env: { wasm: { numThreads: number } } }
    ort.env.wasm.numThreads = 1
    const session = await ortDepthSession(ort, `${MODELS}/model_quantized.onnx`)
    for (const f of readdirSync(PHOTOS!).filter(f => f.endsWith('.ppm')).sort()) {
      const picture = loadPpm(`${PHOTOS}/${f}`)
      const t = Date.now()
      const map = await runDepthModel(picture, session)
      const ms = Date.now() - t
      // no mark in these photographs, so no unit: nearest point taken as 1.2 m, farthest as 5 m, only to look at it
      let lo = Infinity, hi = -Infinity
      for (const v of map.data) { if (v < lo) lo = v; if (v > hi) hi = v }
      const z = Float32Array.from(map.data, v => 1 / (1 / 5 + (v - lo) / (hi - lo) * (1 / 1.2 - 1 / 5)))
      const lens = lensGuess(picture.width, picture.height).lens
      const cloud = depthToCloud(picture, { width: map.width, height: map.height, z, doubt: 1, from: 'one-depth' }, lens, { pos: [0, 0, 0], rot: [0, 0, 0, 1] }, 2)
      if (OUT) {
        const grey = new Uint8ClampedArray(map.width * map.height * 4)
        for (let i = 0; i < map.data.length; i++) { const g = (map.data[i]! - lo) / (hi - lo) * 255; grey[i * 4] = grey[i * 4 + 1] = grey[i * 4 + 2] = g; grey[i * 4 + 3] = 255 }
        const name = f.replace('.ppm', '')
        savePpm(`${OUT}/real-${name}-depth.ppm`, { width: map.width, height: map.height, data: grey })
        // seen from half a metre to the right, turned back towards the middle
        const side: Pose = { pos: [0.6, 0.15, 0.3], rot: qexp([0, 0.22, 0]) }
        savePpm(`${OUT}/real-${name}-side.ppm`, splat(cloud, side, { ...lens, width: 800, height: 600, fx: lens.fx * 800 / picture.width, fy: lens.fx * 800 / picture.width, cx: 400, cy: 300 }))
      }
      note(`real photo ${f}: ${picture.width} x ${picture.height}, ${ms} ms, ${cloud.count} points`)
    }
  }, 580000)
})
