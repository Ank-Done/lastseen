// The log of a house: signed entries that are only ever added. Everything a circle shares is one of these.

import type { Anchor, Keyframe, Rights, Room, Scan, Sighting, Thing } from '../model'
import { b64, canon, sha256, utf8 } from '../store/bytes'
import type { Identity, PubKey, Sealed } from './keys'
import { memberIdOf, sign, verify } from './keys'

/** A member as the circle knows them: the model's Member plus the public keys and, for guests, what they were given. */
export interface MemberCard {
  id: string; name: string; colour: string; rights: Rights; until?: number
  sign: PubKey; box: PubKey
  /** Guests only: the rooms and the things they may know about. */
  rooms?: string[]; things?: string[]
}

export interface Camera { id: string; name: string; roomId?: string; /** The member whose device runs the camera and signs for it. */ hostId: string }

export type Body =
  | { t: 'genesis'; house: { name: string; demo?: boolean }; founder: MemberCard; salt: string }
  /** `keep`, when an owner takes rooms or things away from a guest: that guest's earlier reports the owner had and
   *  the new card would not allow. Others of that kind are refused by everybody, whatever date they claim. */
  | { t: 'member'; card: MemberCard; keep?: string[] }
  /** `keep`: the entries of that member the owner had when taking the access away. Later ones are refused by everybody. */
  | { t: 'revoke'; memberId: string; keep: string[] }
  /** New secret for finding each other, sealed for each remaining member. Written after access was taken away. */
  | { t: 'epoch'; n: number; sealed: Record<string, Sealed> }
  | { t: 'room'; room: Room; gone?: true }
  | { t: 'anchor'; anchor: Anchor; gone?: true }
  | { t: 'camera'; camera: Camera; gone?: true }
  | { t: 'thing'; thing: Thing }
  | { t: 'sighting'; sighting: Sighting }
  /** A correction never changes an entry: it adds this one. */
  | { t: 'retract'; entryId: string; why?: string }
  | { t: 'keyframe'; keyframe: Keyframe; gone?: true }
  | { t: 'scan'; mesh?: Scan['mesh'] | null; cloud?: string | null }

export const ADMIN: ReadonlySet<Body['t']> = new Set(['genesis', 'member', 'revoke', 'epoch'])

export interface Entry {
  /** SHA-256 over house, author, times and body. The same content always has the same id, so merging is a union. */
  id: string
  /** House id; empty in the first entry, whose own id is the house id. */
  h: string
  /** Author: a member id. */
  a: string
  /** The author's clock when writing, ms. Shown to people; not trusted for order on its own. */
  at: number
  /** The latest moment (in the order below) of anything the author's device had when writing. Keeps "after" true when clocks differ. */
  seen: number
  b: Body
  /** Signature of the author over the id. */
  sig: string
  /** Sightings only: a second signature over a version without place, picture and note. See `Stub`. */
  ss?: string
}

/** What may be told about a sighting to the owner of the thing when the place itself is not theirs to know: who, when, what. */
export interface Stub { h: string; a: string; at: number; seen: number; thingId: string; what: Sighting['what']; c: string }
/** `top`, set by the device that keeps the notice: a notice that claims a time in this device's future counts as
 *  no later than this, so that the next report the owner can see takes its place. */
export interface SignedStub { stub: Stub; ss: string; top?: number }

const hash = async (s: string): Promise<string> => b64(await sha256(utf8(s)))

export const entryId = (h: string, a: string, at: number, seen: number, b: Body): Promise<string> => hash(canon({ h, a, at, seen, b }))

export async function stubOf(e: Entry): Promise<Stub | undefined> {
  if (e.b.t !== 'sighting') return undefined
  return { h: e.h, a: e.a, at: e.at, seen: e.seen, thingId: e.b.sighting.thingId, what: e.b.sighting.what, c: await hash('ls1c:' + e.id) }
}
const stubMessage = async (s: Stub): Promise<Uint8Array> => utf8('ls1s:' + (await hash(canon(s))))

export async function makeEntry(me: Identity, h: string, at: number, seen: number, b: Body): Promise<Entry> {
  const id = await entryId(h, me.id, at, seen, b)
  const e: Entry = { id, h, a: me.id, at, seen, b, sig: await sign(me, utf8('ls1e:' + id)) }
  const stub = await stubOf(e)
  if (stub) e.ss = await sign(me, await stubMessage(stub))
  return e
}

/** Is this entry what it says and written by the holder of `key`? Checks the id, both signatures and that numbers are sane. */
export async function checkEntry(e: Entry, key: PubKey): Promise<boolean> {
  try {
    if (typeof e.at !== 'number' || typeof e.seen !== 'number' || !Number.isFinite(e.at) || !Number.isFinite(e.seen)) return false
    if (e.id !== (await entryId(e.h, e.a, e.at, e.seen, e.b))) return false
    if (!(await verify(key, e.sig, utf8('ls1e:' + e.id)))) return false
    const stub = await stubOf(e)
    if (stub && (!e.ss || !(await verify(key, e.ss, await stubMessage(stub))))) return false
    return true
  } catch { return false }
}

export async function checkStub(s: SignedStub, key: PubKey): Promise<boolean> {
  try { return await verify(key, s.ss, await stubMessage(s.stub)) } catch { return false }
}

/** A card is only good if its id is made from its own signing key. */
export async function checkCard(c: MemberCard): Promise<boolean> {
  try { return c.id === (await memberIdOf(c.sign)) && typeof c.name === 'string' && c.name.length <= 80 } catch { return false }
}

/** An entry as it lies on this device: with the moment it arrived here. */
export interface Row { id: string; e: Entry; rx: number; [k: string]: unknown }
