// One encrypted file: a backup of a house, or a bundle for one member. The way that always works when no network does.
//
// Layout:  "LSEEN1\n" | u32 header length | header (JSON, readable, holds no secret) | chunks
// A chunk: u32 length | AES-256-GCM(key, iv = 8 random bytes of the file + u32 chunk number, extra = SHA-256(header) + last?)
// The chunk number and the "last" mark are authenticated, so chunks cannot be reordered, dropped or cut off unnoticed.
// The clear text inside:  u32 length | JSON index | the bytes of every picture, one after another.

import { b64, concat, own, random, readU32, sha256, text, u32, unb64, utf8 } from './bytes'
import type { BlobInfo, HouseRow, Row } from './db'

const MAGIC = utf8('LSEEN1\n')
const CHUNK = 1 << 20
/** OWASP's figure for PBKDF2-HMAC-SHA256 (2023). About a third of a second on a phone, once per file. */
export const PASS_ROUNDS = 600_000

export interface PackHeader {
  v: 1
  kind: 'backup' | 'for-member'
  chunk: number
  iv: string
  /** backup: how the passphrase becomes the key. */
  kdf?: { name: 'PBKDF2'; hash: 'SHA-256'; rounds: number; salt: string }
  /** for-member: filled by src/circle (who it is for, the sender's one-time key, the sender's signature). */
  [k: string]: unknown
}

export interface Bundle {
  house?: HouseRow
  entries: Row[]
  /** Settings that travel with a backup (this device's keys). Never present in a bundle for a member. */
  kv?: Record<string, unknown>
  /** Anything else the writer wants to add; signed and encrypted like the rest. */
  extra?: unknown
  blobs: { info: BlobInfo; bytes: Uint8Array }[]
}

export class BadFile extends Error {
  constructor(why: string) { super(why); this.name = 'BadFile' }
}

export async function keyFromPassphrase(passphrase: string, salt: Uint8Array, rounds = PASS_ROUNDS): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey('raw', own(utf8(passphrase.normalize('NFKC'))), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: own(salt), iterations: rounds }, base, 256))
}

const aes = (key: Uint8Array): Promise<CryptoKey> => crypto.subtle.importKey('raw', own(key), 'AES-GCM', false, ['encrypt', 'decrypt'])

function encodeBundle(b: Bundle): Uint8Array {
  const index = utf8(JSON.stringify({ house: b.house, entries: b.entries, kv: b.kv, extra: b.extra, blobs: b.blobs.map((x) => x.info) }))
  return concat(u32(index.byteLength), index, ...b.blobs.map((x) => x.bytes))
}

function decodeBundle(plain: Uint8Array): Bundle {
  if (plain.byteLength < 4) throw new BadFile('the file is empty inside')
  const n = readU32(plain, 0)
  if (4 + n > plain.byteLength) throw new BadFile('the file is cut off')
  const index = JSON.parse(text(plain.subarray(4, 4 + n))) as { house?: HouseRow; entries: Row[]; kv?: Record<string, unknown>; extra?: unknown; blobs: BlobInfo[] }
  let at = 4 + n
  const blobs = index.blobs.map((info) => {
    if (at + info.size > plain.byteLength) throw new BadFile('the file is cut off')
    const bytes = plain.slice(at, at + info.size)
    at += info.size
    return { info, bytes }
  })
  return { house: index.house, entries: index.entries, kv: index.kv, extra: index.extra, blobs }
}

/** Writes the file. `header` is stored readable; put no secret in it. */
export async function sealBundle(bundle: Bundle, key: Uint8Array, header: Omit<PackHeader, 'v' | 'chunk' | 'iv'>): Promise<Uint8Array<ArrayBuffer>> {
  const iv = random(8)
  const head = utf8(JSON.stringify({ ...header, v: 1, chunk: CHUNK, iv: b64(iv) }))
  const headHash = await sha256(head)
  const k = await aes(key)
  const plain = encodeBundle(bundle)
  const out: Uint8Array[] = [MAGIC, u32(head.byteLength), head]
  const count = Math.max(1, Math.ceil(plain.byteLength / CHUNK))
  for (let i = 0; i < count; i++) {
    const part = plain.subarray(i * CHUNK, Math.min(plain.byteLength, (i + 1) * CHUNK))
    const extra = concat(headHash, new Uint8Array([i === count - 1 ? 1 : 0]))
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: concat(iv, u32(i)), additionalData: extra }, k, own(part)))
    out.push(u32(ct.byteLength), ct)
  }
  return concat(...out)
}

export function readHeader(file: Uint8Array): { header: PackHeader; head: Uint8Array; body: number } {
  if (file.byteLength < MAGIC.byteLength + 4 || text(file.subarray(0, MAGIC.byteLength)) !== text(MAGIC)) throw new BadFile('this is not a Lastseen file')
  const n = readU32(file, MAGIC.byteLength)
  const from = MAGIC.byteLength + 4
  if (n > 1 << 20 || from + n > file.byteLength) throw new BadFile('the file is cut off')
  const head = file.subarray(from, from + n)
  let header: PackHeader
  try { header = JSON.parse(text(head)) as PackHeader } catch { throw new BadFile('the file is damaged') }
  if (header.v !== 1) throw new BadFile('this file was written by a newer version of the app')
  return { header, head, body: from + n }
}

/** Reads the file. A wrong key, a changed byte or a missing end all give BadFile; nothing is returned half read. */
export async function openBundle(file: Uint8Array, key: Uint8Array): Promise<Bundle> {
  const { header, head, body } = readHeader(file)
  const headHash = await sha256(head)
  const iv = unb64(header.iv)
  const k = await aes(key)
  const parts: Uint8Array[] = []
  let at = body
  let last = false
  for (let i = 0; at < file.byteLength; i++) {
    if (last) throw new BadFile('there is something after the end of the file')
    if (at + 4 > file.byteLength) throw new BadFile('the file is cut off')
    const n = readU32(file, at)
    at += 4
    if (at + n > file.byteLength) throw new BadFile('the file is cut off')
    const ct = file.subarray(at, at + n)
    at += n
    last = at === file.byteLength
    const extra = concat(headHash, new Uint8Array([last ? 1 : 0]))
    try {
      parts.push(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: concat(iv, u32(i)), additionalData: extra }, k, own(ct))))
    } catch {
      throw new BadFile(i === 0 ? 'wrong passphrase, or the file is not for this device' : 'the file is damaged or cut off')
    }
  }
  if (!last) throw new BadFile('the file is cut off')
  return decodeBundle(concat(...parts))
}

/** A backup under a passphrase. `rounds` is only lowered in tests. */
export async function sealWithPassphrase(bundle: Bundle, passphrase: string, rounds = PASS_ROUNDS): Promise<Uint8Array<ArrayBuffer>> {
  if (passphrase.length < 8) throw new Error('the passphrase needs at least 8 characters')
  const salt = random(16)
  const key = await keyFromPassphrase(passphrase, salt, rounds)
  return sealBundle(bundle, key, { kind: 'backup', kdf: { name: 'PBKDF2', hash: 'SHA-256', rounds, salt: b64(salt) } })
}

export async function openWithPassphrase(file: Uint8Array, passphrase: string): Promise<Bundle> {
  const { header } = readHeader(file)
  if (header.kind !== 'backup' || !header.kdf) throw new BadFile('this file is a bundle for one member, not a backup')
  // A file could ask for absurd work; refuse above ten times what we write ourselves.
  if (header.kdf.rounds > PASS_ROUNDS * 10) throw new BadFile('the file is damaged')
  return openBundle(file, await keyFromPassphrase(passphrase, unb64(header.kdf.salt), header.kdf.rounds))
}
