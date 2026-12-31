/// <reference types="node" />
// Writes a rendered picture to disk so that a person can look at it. Tests only.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
export function savePpm(path: string, p: { width: number; height: number; data: Uint8ClampedArray | Uint8Array }): void {
  const head = Buffer.from(`P6\n${p.width} ${p.height}\n255\n`)
  const body = Buffer.alloc(p.width * p.height * 3)
  for (let i = 0; i < p.width * p.height; i++) { body[i * 3] = p.data[i * 4]!; body[i * 3 + 1] = p.data[i * 4 + 1]!; body[i * 3 + 2] = p.data[i * 4 + 2]! }
  writeFileSync(path, Buffer.concat([head, body]))
}

/** Prints a line of results, and keeps it in SEE_OUT/results.txt when that folder is given. */
export function note(...parts: unknown[]): void {
  const line = parts.map(p => typeof p === 'string' ? p : JSON.stringify(p)).join(' ')
  console.log(line)
  const out = process.env.SEE_OUT
  if (out) appendFileSync(out + '/results.txt', line + '\n')
}

/** Reads a binary PPM (P6) as a picture. Tests only: photographs are turned into PPM by testing/photos.py. */
export function loadPpm(path: string): { width: number; height: number; data: Uint8ClampedArray } {
  const b = readFileSync(path)
  let p = 0
  const word = (): string => { while (b[p] === 10 || b[p] === 32 || b[p] === 13 || b[p] === 9) p++; const s = p; while (b[p]! > 32) p++; return b.toString('latin1', s, p) }
  if (word() !== 'P6') throw new Error('not a binary PPM: ' + path)
  const width = Number(word()), height = Number(word()); word(); p++
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) { data[i * 4] = b[p + i * 3]!; data[i * 4 + 1] = b[p + i * 3 + 1]!; data[i * 4 + 2] = b[p + i * 3 + 2]!; data[i * 4 + 3] = 255 }
  return { width, height, data }
}
