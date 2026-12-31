// Small helpers for bytes and text. No dependencies; works in a browser, a worker and Node.

const enc = new TextEncoder()
const dec = new TextDecoder()

export const utf8 = (s: string): Uint8Array => enc.encode(s)
export const text = (b: Uint8Array): string => dec.decode(b)

/** A copy with its own ArrayBuffer: WebCrypto wants that type, and a view on a larger buffer must not leak. */
export function own(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(b.byteLength)
  out.set(b)
  return out
}

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let n = 0
  for (const p of parts) n += p.byteLength
  const out = new Uint8Array(n)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.byteLength }
  return out
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const B64_BACK = new Int16Array(128).fill(-1)
for (let i = 0; i < B64.length; i++) B64_BACK[B64.charCodeAt(i)] = i
B64_BACK['+'.charCodeAt(0)] = 62
B64_BACK['/'.charCodeAt(0)] = 63

/** base64url without padding. */
export function b64(b: Uint8Array): string {
  let out = ''
  let i = 0
  for (; i + 2 < b.length; i += 3) {
    const v = (b[i]! << 16) | (b[i + 1]! << 8) | b[i + 2]!
    out += B64[v >> 18]! + B64[(v >> 12) & 63]! + B64[(v >> 6) & 63]! + B64[v & 63]!
  }
  if (i + 1 === b.length) {
    const v = b[i]! << 16
    out += B64[v >> 18]! + B64[(v >> 12) & 63]!
  } else if (i + 2 === b.length) {
    const v = (b[i]! << 16) | (b[i + 1]! << 8)
    out += B64[v >> 18]! + B64[(v >> 12) & 63]! + B64[(v >> 6) & 63]!
  }
  return out
}

/** Reads base64url or plain base64, with or without padding. Throws on anything else. */
export function unb64(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.replace(/=+$/, '')
  if (clean.length % 4 === 1) throw new Error('not base64')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let acc = 0
  let bits = 0
  let at = 0
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i)
    const v = c < 128 ? B64_BACK[c]! : -1
    if (v < 0) throw new Error('not base64')
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) { bits -= 8; out[at++] = (acc >> bits) & 255 }
  }
  return out
}

export async function sha256(b: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', own(b)))
}

export function random(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n))
}

/** A random id that is safe in a URL and a QR code. 12 bytes: no clashes in one house, short enough to print. */
export const newId = (bytes = 12): string => b64(random(bytes))

/** One fixed text for one value: keys sorted, no spaces, `undefined` left out. What gets hashed and signed. */
export function canon(v: unknown): string {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('cannot sign a number that is not finite')
    return JSON.stringify(v)
  }
  if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : canon(x))).join(',') + ']'
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}'
  }
  throw new Error('cannot sign a ' + typeof v)
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  let d = 0
  for (let i = 0; i < a.byteLength; i++) d |= a[i]! ^ b[i]!
  return d === 0
}

export function u32(n: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n)
  return b
}
export const readU32 = (b: Uint8Array, at: number): number => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at)
