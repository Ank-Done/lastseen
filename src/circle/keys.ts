// Keys made in the browser with WebCrypto. Nothing here leaves the device except public keys and signatures.
//
// Two families, because phones differ: 'ed' is Ed25519 + X25519 (Safari 17, Chrome 137, Firefox 130 and later),
// 'p256' is ECDSA + ECDH on P-256 (every browser with WebCrypto). A device uses 'ed' when it can; every device
// can check and answer both, so a circle may mix them.

import { b64, canon, concat, own, sha256, unb64, utf8 } from '../store/bytes'

export type Alg = 'ed' | 'p256'
/** A public key as it travels: the family and the raw key, base64url. */
export interface PubKey { alg: Alg; key: string }
/** This device's keys for one house. Kept in IndexedDB; the private halves never travel (a backup may hold them, encrypted). */
export interface Identity { id: string; sign: PubKey; box: PubKey; signJwk: JsonWebKey; boxJwk: JsonWebKey }

const SIGN: Record<Alg, { gen: AlgorithmIdentifier | EcKeyGenParams; use: AlgorithmIdentifier | EcdsaParams }> = {
  ed: { gen: { name: 'Ed25519' }, use: { name: 'Ed25519' } },
  p256: { gen: { name: 'ECDSA', namedCurve: 'P-256' }, use: { name: 'ECDSA', hash: 'SHA-256' } },
}
const BOX: Record<Alg, AlgorithmIdentifier | EcKeyGenParams> = {
  ed: { name: 'X25519' },
  p256: { name: 'ECDH', namedCurve: 'P-256' },
}

let best: Promise<Alg> | undefined
/** The best family this browser can do. */
export function bestAlg(): Promise<Alg> {
  best ??= (async () => {
    try {
      await crypto.subtle.generateKey(SIGN.ed.gen, false, ['sign', 'verify'])
      await crypto.subtle.generateKey(BOX.ed, false, ['deriveBits'])
      return 'ed' as const
    } catch { return 'p256' as const }
  })()
  return best
}

const rawPub = async (k: CryptoKey): Promise<string> => b64(new Uint8Array(await crypto.subtle.exportKey('raw', k)))

/** A member's id is made from the signing key, so nobody can claim somebody else's id with a key of their own. */
export async function memberIdOf(sign: PubKey): Promise<string> {
  return 'm' + b64((await sha256(utf8(canon(sign)))).subarray(0, 12))
}

export async function makeIdentity(alg?: Alg): Promise<Identity> {
  const a = alg ?? (await bestAlg())
  const s = (await crypto.subtle.generateKey(SIGN[a].gen, true, ['sign', 'verify'])) as CryptoKeyPair
  const x = (await crypto.subtle.generateKey(BOX[a], true, ['deriveBits'])) as CryptoKeyPair
  const sign: PubKey = { alg: a, key: await rawPub(s.publicKey) }
  return {
    id: await memberIdOf(sign), sign, box: { alg: a, key: await rawPub(x.publicKey) },
    signJwk: await crypto.subtle.exportKey('jwk', s.privateKey), boxJwk: await crypto.subtle.exportKey('jwk', x.privateKey),
  }
}

export async function sign(me: Identity, message: Uint8Array): Promise<string> {
  const k = await crypto.subtle.importKey('jwk', me.signJwk, SIGN[me.sign.alg].gen, false, ['sign'])
  return b64(new Uint8Array(await crypto.subtle.sign(SIGN[me.sign.alg].use, k, own(message))))
}

/** False for a wrong signature and for anything malformed; never throws. */
export async function verify(pub: PubKey, signature: string, message: Uint8Array): Promise<boolean> {
  try {
    const spec = SIGN[pub.alg]
    if (!spec) return false
    const k = await crypto.subtle.importKey('raw', unb64(pub.key), spec.gen, false, ['verify'])
    return await crypto.subtle.verify(spec.use, k, unb64(signature), own(message))
  } catch { return false }
}

// ---- agreeing on a secret with another device

export interface OneTime { pub: PubKey; priv: CryptoKey }
export async function oneTimeKey(alg: Alg): Promise<OneTime> {
  const p = (await crypto.subtle.generateKey(BOX[alg], false, ['deriveBits'])) as CryptoKeyPair
  return { pub: { alg, key: await rawPub(p.publicKey) }, priv: p.privateKey }
}

async function agree(priv: CryptoKey, theirs: PubKey): Promise<Uint8Array<ArrayBuffer>> {
  const pub = await crypto.subtle.importKey('raw', unb64(theirs.key), BOX[theirs.alg], false, [])
  const name = theirs.alg === 'ed' ? 'X25519' : 'ECDH'
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name, public: pub }, priv, 256))
  // X25519 gives all zeros for a few bad public keys; a secret everybody knows is no secret.
  if (bits.every((x) => x === 0)) throw new Error('bad key')
  return bits
}

export async function hkdf(secret: Uint8Array, salt: Uint8Array, info: string, bytes = 32): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', own(secret), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: own(salt), info: own(utf8(info)) }, k, bytes * 8))
}

export async function hmac(key: Uint8Array, message: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', own(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, own(message)))
}

/** The secret two one-time keys share, bound to `info` and to both public keys. */
export async function sharedSecret(mine: OneTime, theirs: PubKey, info: string): Promise<Uint8Array<ArrayBuffer>> {
  if (mine.pub.alg !== theirs.alg) throw new Error('the two devices picked different key families')
  const [a, b] = [mine.pub.key, theirs.key].sort()
  return hkdf(await agree(mine.priv, theirs), utf8(a + '|' + b), info)
}

// ---- a small secret for one member (sealed to their box key), and symmetric boxes

export async function aesSeal(key: Uint8Array, plain: Uint8Array, extra: Uint8Array = new Uint8Array()): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const k = await crypto.subtle.importKey('raw', own(key), 'AES-GCM', false, ['encrypt'])
  return concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: own(extra) }, k, own(plain))))
}

export async function aesOpen(key: Uint8Array, sealed: Uint8Array, extra: Uint8Array = new Uint8Array()): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', own(key), 'AES-GCM', false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: own(sealed.subarray(0, 12)), additionalData: own(extra) }, k, own(sealed.subarray(12))))
}

export interface Sealed { eph: PubKey; ct: string }

/** Only the holder of `to`'s private half can read it. A fresh one-time key per message. */
export async function sealTo(to: PubKey, plain: Uint8Array, info: string): Promise<Sealed> {
  const eph = await oneTimeKey(to.alg)
  const key = await hkdf(await agree(eph.priv, to), utf8(eph.pub.key + '|' + to.key), info)
  return { eph: eph.pub, ct: b64(await aesSeal(key, plain)) }
}

export async function openSealed(me: Identity, sealed: Sealed, info: string): Promise<Uint8Array<ArrayBuffer>> {
  if (sealed.eph.alg !== me.box.alg) throw new Error('not sealed for this device')
  const priv = await crypto.subtle.importKey('jwk', me.boxJwk, BOX[me.box.alg], false, ['deriveBits'])
  const key = await hkdf(await agree(priv, sealed.eph), utf8(sealed.eph.key + '|' + me.box.key), info)
  return aesOpen(key, unb64(sealed.ct))
}

/** Six digits two people can read to each other to be sure they look at the same request. */
export async function sayCode(...parts: string[]): Promise<string> {
  const h = await sha256(utf8(parts.join('|')))
  const n = ((h[0]! << 16) | (h[1]! << 8) | h[2]!) % 1_000_000
  const s = n.toString().padStart(6, '0')
  return s.slice(0, 3) + ' ' + s.slice(3)
}
