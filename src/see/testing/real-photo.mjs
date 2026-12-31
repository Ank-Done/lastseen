// Turns the photos of docs/real-photo-test.md into a table of errors: <folder>/errors.md.
//   node src/see/testing/real-photo.mjs <folder with the photos> [frame width in mm] [distance between middles in mm]
// Needs Python with Pillow (to read JPEG and turn it upright). Heavy: run it through the queue.
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const folder = process.argv[2]
if (!folder) { console.error('usage: node src/see/testing/real-photo.mjs <folder with the photos> [frame mm] [apart mm]'); process.exit(2) }
const dir = resolve(folder)
const py = spawnSync('python', ['-I', resolve(here, 'photos.py'), dir, resolve(dir, 'ppm')], { stdio: 'inherit' })
if (py.status !== 0) { console.error('Could not read the photos. Is Python with Pillow there? HEIC photos must be saved as JPEG first.'); process.exit(1) }
const env = { ...process.env, SEE_REAL: dir }
if (process.argv[3]) env.SEE_REAL_FRAME_MM = process.argv[3]
if (process.argv[4]) env.SEE_REAL_APART_MM = process.argv[4]
const root = resolve(here, '../../..')
const run = spawnSync(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', 'src/see/real-photo.test.ts'], { cwd: root, env, stdio: 'inherit' })
process.exit(run.status ?? 1)
