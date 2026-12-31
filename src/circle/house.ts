// One house on this device: its log, this device's keys, and every read and write the app and the agents make.

import type { Anchor, Keyframe, Member, Place, Rights, Room, Scan, Sighting, Thing } from '../model'
import type { Bundle, Store } from '../store'
import { b64, canon, newId, random, readHeader, sealBundle, sealWithPassphrase, sha256, openBundle, unb64, utf8, StoreFull, BadFile } from '../store'
import type { LastHad, Rules, Told, TrailStep } from './answer'
import { RULES, trail, whereIs, whereIsThing, whoHadItLast } from './answer'
import type { Body, Camera, Entry, MemberCard, Row, SignedStub } from './entries'
import { ADMIN, checkCard, checkEntry, checkStub, makeEntry, stubOf } from './entries'
import type { View } from './gate'
import { asMember, hiddenFromOwner, mayKnow, picturesOf, sees, stubOrder, viewFor, whoCanSee } from './gate'
import type { Identity, Sealed } from './keys'
import { aesOpen, aesSeal, hkdf, hmac, openSealed, sayCode, sealTo, sign, verify } from './keys'
import type { SRec, State } from './state'
import { CLOCK_SLACK, active, build, cardNow, effOf, guestLeans, roomNow } from './state'
import type { SessionOptions } from './sync'
import { Session } from './sync'
import type { Transport } from './transport'

export type HouseEvent = 'change' | 'peers' | 'full' | 'revoked' | 'epoch' | 'invites'
export interface InviteOptions { rights: Rights; until?: number; rooms?: string[]; things?: string[]; /** How long the invitation itself is good. Default: one day. */ validMs?: number }
export interface Invite { link: string; code: string; expires: number }
interface InviteRec extends InviteOptions { secret: string; expires: number; used?: string }
export interface JoinAsk { name: string; /** Six digits; the same on the joiner's screen. Compare them aloud before saying yes. */ code: string; rights: Rights }
export const JOIN_CODE = 'LS1J:'
const MAX_ENTRY = 64 * 1024
/** How long a device still listens at a meeting place the circle has left, for members who were away. After that
 *  nobody is there any more, and somebody who was away longer comes back with a file (`exportFor`). */
export const OLD_PLACE_MS = 14 * 24 * 3600_000
/** The kinds of entry a house keeps. There is none for where a member is: a person's position is never written down. */
const KINDS: ReadonlySet<string> = new Set(['genesis', 'member', 'revoke', 'epoch', 'room', 'anchor', 'camera', 'thing', 'sighting', 'retract', 'keyframe', 'scan'])

export interface ParsedInvite { h: string; s: string; x: number }
export function parseInvite(text: string): ParsedInvite {
  const i = text.indexOf(JOIN_CODE)
  if (i < 0) throw new Error('this is not an invitation')
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64(text.slice(i + JOIN_CODE.length).trim()))) as ParsedInvite
    if (typeof p.h !== 'string' || typeof p.s !== 'string' || typeof p.x !== 'number') throw new Error()
    return p
  } catch { throw new Error('this invitation is damaged') }
}
const joinKey = (inv: ParsedInvite): Promise<Uint8Array<ArrayBuffer>> => hkdf(unb64(inv.s), utf8(inv.h), 'ls1 join')
/** Where an invitation's two devices meet. */
export async function inviteMeeting(inv: ParsedInvite): Promise<{ topic: string; password: string }> {
  return { topic: 'j' + b64(await hmac(unb64(inv.s), utf8('ls1 invite room'))).slice(0, 30), password: b64(await hmac(unb64(inv.s), utf8('ls1 invite pass'))) }
}

export class House {
  private rows = new Map<string, Row>()
  private st: State
  private stubs: SignedStub[] = []
  private secret: Uint8Array = new Uint8Array()
  /** Older secrets, newest first: devices that were away still knock at the old meeting place. */
  private oldSecrets: string[] = []
  /** When this device left each of them (same order). */
  private oldSince: number[] = []
  private epochN = 0
  private listeners = new Map<HouseEvent, Set<(x?: unknown) => void>>()
  private sessions = new Set<Session>()
  private viewCache = new Map<string, { version: number; view: View }>()
  private version = 0
  private chain: Promise<unknown> = Promise.resolve()
  /** Shown on the joiner's screen after joining by invitation. */
  joinCode?: string

  private constructor(readonly id: string, private readonly store: Store, private me: Identity, readonly now: () => number) {
    this.st = build(id, [])
  }

  static async load(store: Store, id: string, now: () => number): Promise<House> {
    const me = await store.get<Identity>(id, 'identity')
    if (!me) throw new Error('this device has no keys for that house')
    const h = new House(id, store, me, now)
    for (const row of await store.entries<Row>(id)) h.rows.set(row.id, row)
    h.st = build(id, h.rows.values())
    h.stubs = (await store.get<SignedStub[]>(id, 'stubs')) ?? []
    h.secret = unb64((await store.get<string>(id, 'secret')) ?? '')
    h.epochN = (await store.get<number>(id, 'epoch')) ?? 0
    h.oldSecrets = (await store.get<string[]>(id, 'oldSecrets')) ?? []
    h.oldSince = (await store.get<number[]>(id, 'oldSince')) ?? []
    // A house stored before the time limit existed: its old meeting places count as left today.
    if (h.oldSince.length < h.oldSecrets.length) {
      while (h.oldSince.length < h.oldSecrets.length) h.oldSince.push(now())
      await store.set(id, 'oldSince', h.oldSince)
    }
    return h
  }

  /** Makes a house on this device: its first entry names the founder as owner. */
  static async found(store: Store, me: Identity, opts: { name: string; me: { name: string; colour: string }; demo?: boolean }, now: () => number): Promise<House> {
    const founder: MemberCard = { id: me.id, name: opts.me.name, colour: opts.me.colour, rights: 'owner', sign: me.sign, box: me.box }
    const at = now()
    const e = await makeEntry(me, '', at, 0, { t: 'genesis', house: { name: opts.name, ...(opts.demo ? { demo: true } : {}) }, founder, salt: newId() })
    await store.putHouse({ id: e.id, name: opts.name, ...(opts.demo ? { demo: true } : {}), addedAt: at })
    await store.set(e.id, 'identity', me)
    await store.set(e.id, 'secret', b64(random(32)))
    await store.set(e.id, 'epoch', 0)
    await store.addEntries(e.id, [{ id: e.id, e, rx: at }])
    return House.load(store, e.id, now)
  }

  // ---------------------------------------------------------------- events

  on(ev: HouseEvent, cb: (x?: unknown) => void): () => void {
    const set = this.listeners.get(ev) ?? new Set()
    set.add(cb)
    this.listeners.set(ev, set)
    return () => set.delete(cb)
  }
  /** For sync.ts. */
  emit(ev: HouseEvent, x?: unknown): void { for (const cb of this.listeners.get(ev) ?? []) { try { cb(x) } catch { /* a listener's problem */ } } }

  // ---------------------------------------------------------------- who am I

  get myId(): string { return this.me.id }
  get member(): Member | undefined { const c = active(this.st.members.get(this.me.id), this.now()); return c ? asMember(c) : undefined }
  get name(): string { return this.st.name }
  /** For sync.ts and tests: the state built from everything on this device. Not for screens or agents: use `view`. */
  get state(): State { return this.st }
  get identity(): Identity { return this.me }
  card(id: string): MemberCard | undefined { return cardNow(this.st.members.get(id)) }

  // ---------------------------------------------------------------- reading: all of it through the gate

  /** What `asker` may know, and nothing else. Screens, agents and shared copies read only from this. */
  view(asker: string = this.me.id): View {
    const now = this.now()
    const hit = this.viewCache.get(asker)
    if (hit && hit.version === this.version && active(this.st.members.get(asker), now) && !this.accessEndsBetween(hit.view.now, now)) return { ...hit.view, now }
    const view = viewFor(this.st, asker, now, asker === this.me.id ? this.stubs : [])
    this.viewCache.set(asker, { version: this.version, view })
    return view
  }
  private accessEndsBetween(a: number, b: number): boolean {
    for (const m of this.st.members.values()) { const u = cardNow(m)?.until; if (u !== undefined && u >= a && u < b) return true }
    return false
  }

  whereIs(text: string, asker?: string, rules: Rules = RULES): Told { return whereIs(this.view(asker), text, rules) }
  whereIsThing(thingId: string, asker?: string, rules: Rules = RULES): Told {
    const view = this.view(asker)
    const thing = view.things.find((t) => t.id === thingId)
    if (!view.me) return { state: 'unknown', reason: 'not-allowed', notes: [] }
    return thing ? whereIsThing(view, thing, rules) : { state: 'unknown', reason: 'no-such-thing', notes: [] }
  }
  trail(thingId: string, asker?: string): TrailStep[] { return trail(this.view(asker), thingId) }
  whoHadItLast(thingId: string, asker?: string): LastHad { return whoHadItLast(this.view(asker), thingId) }

  /** Who may know what happens in a room. Open to everybody who may know the room: there are no hidden watchers. */
  whoCanSee(roomId: string, asker: string = this.me.id): Member[] {
    const card = active(this.st.members.get(asker), this.now())
    const room = roomNow(this.st.rooms.get(roomId))
    if (!card || !room || !mayKnow(card, room)) return []
    return whoCanSee(this.st, roomId, this.now())
  }

  /** The one answer to "who can see this?", for screens and agents; it is the rule the gate itself applies, guests included.
   *  `{ roomId }`: everybody who may know what happens in that room now.
   *  `{ thingId }`: everybody who is told where that thing is now (they may have its newest report; with no report yet, they know the thing).
   *  Empty when the asker may not know the room or the thing. It says what the asker's own device could say, no more. */
  whoSees(target: { roomId: string } | { thingId: string }, asker: string = this.me.id): Member[] {
    const view = this.view(asker)
    const ids = 'roomId' in target ? view.seers?.rooms[target.roomId] : view.seers?.things[target.thingId]
    return ids ? view.members.filter((m) => ids.includes(m.id)) : []
  }

  private visibleRows(memberId: string): Row[] {
    const now = this.now()
    const out: Row[] = []
    for (const row of this.rows.values()) if (sees(this.st, row, memberId, now)) out.push(row)
    return out
  }

  /** The bytes of a picture, if the asker may see an entry that shows it. */
  async picture(id: string, asker: string = this.me.id): Promise<Blob | undefined> {
    if (!picturesOf(this.visibleRows(asker)).has(id)) return undefined
    const b = await this.store.getBlob(this.id, id)
    return b ? new Blob([b.bytes], { type: b.type }) : undefined
  }

  // ---------------------------------------------------------------- writing: signed, added, never changed

  /** One thing at a time: two writes may not both think they are the latest. */
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async append(b: Body, at: number = this.now()): Promise<Entry> {
    return this.queue(async () => {
      if (!active(this.st.members.get(this.me.id), this.now())) throw new Error('this device is no longer in the circle of this house')
      const e = await makeEntry(this.me, this.id, at, this.st.maxEff, b)
      if (canon(e).length > MAX_ENTRY) throw new Error('too much text in one entry')
      const row: Row = { id: e.id, e, rx: at }
      const next = new Map(this.rows).set(e.id, row)
      const st = build(this.id, next.values())
      const why = st.refused.get(e.id)
      if (why) throw new Error(why)
      await this.store.addEntries(this.id, [row])
      this.rows = next
      this.changed(st, [row])
      return e
    })
  }

  private changed(st: State, fresh: Row[]): void {
    this.st = st
    this.version++
    this.viewCache.clear()
    void this.store.putHouse({ id: this.id, name: st.name, ...(st.demo ? { demo: true } : {}), addedAt: this.rows.get(this.id)?.rx ?? 0 }).catch(() => undefined)
    for (const s of this.sessions) s.fresh(fresh)
    this.emit('change')
  }

  private async keepPicture(p: Blob | Uint8Array | string | undefined, type = 'image/jpeg'): Promise<string | undefined> {
    if (p === undefined || typeof p === 'string') return p
    const bytes = p instanceof Uint8Array ? p : new Uint8Array(await p.arrayBuffer())
    return this.store.putBlob(this.id, bytes, p instanceof Uint8Array ? type : p.type || type, this.now())
  }

  async putThing(t: Omit<Partial<Thing>, 'picture'> & { name: string; picture?: Blob | Uint8Array | string }): Promise<Thing> {
    const picture = await this.keepPicture(t.picture)
    const { picture: _p, ...rest } = t
    const thing: Thing = { otherNames: [], ...rest, id: t.id ?? newId(), ...(picture ? { picture } : {}) }
    await this.append({ t: 'thing', thing })
    return thing
  }
  async retireThing(thingId: string): Promise<void> {
    const old = this.st.things.get(thingId)?.thing
    if (!old) throw new Error('no such thing')
    await this.append({ t: 'thing', thing: { ...old, retired: true } })
  }

  /** A sighting, signed by this device's member. `camera`: the id of a camera this device runs. */
  async report(r: { thingId: string; what: Sighting['what']; place?: Place; picture?: Blob | Uint8Array | string; note?: string; at?: number; camera?: string; id?: string }): Promise<Sighting> {
    if (r.place) {
      const ok = r.place.at.every(Number.isFinite) && Number.isFinite(r.place.doubt) && r.place.doubt >= 0
      if (!ok) throw new Error('a place needs three numbers and a doubt that is not negative')
    }
    if (!this.st.things.has(r.thingId)) throw new Error('no such thing is registered in this house')
    const now = this.now()
    // When it was seen may be earlier than now (a photo from yesterday), never later.
    const at = Math.min(r.at ?? now, now)
    const picture = await this.keepPicture(r.picture)
    const sighting: Sighting = {
      id: r.id ?? newId(), thingId: r.thingId, at, by: r.camera ? { kind: 'camera', id: r.camera } : { kind: 'member', id: this.me.id }, what: r.what,
      ...(r.place ? { place: r.place } : {}), ...(picture ? { picture } : {}), ...(r.note ? { note: r.note } : {}),
    }
    await this.append({ t: 'sighting', sighting }, now)
    return sighting
  }

  /** A correction: the old sighting stays in the log, marked withdrawn, and the right one (if given) is added. */
  async correct(sightingId: string, replacement?: Omit<Parameters<House['report']>[0], 'thingId'> & { thingId?: string }, why?: string): Promise<Sighting | undefined> {
    // An id is unique per reporter only (somebody else may have used the same one). This device's own report comes first;
    // an entry id always names exactly one.
    const hits = this.st.sightings.filter((s) => s.s.id === sightingId || s.entryId === sightingId)
    const live = hits.filter((s) => !s.retracted)
    const rec = hits.find((s) => s.entryId === sightingId) ?? live.find((s) => s.e.a === this.me.id) ?? hits.find((s) => s.e.a === this.me.id) ?? (live.length === 1 ? live[0] : hits.length === 1 ? hits[0] : undefined)
    if (!rec) throw new Error(hits.length ? 'several people used that id for a sighting; name the one to withdraw by its entry id' : 'no such sighting on this device')
    await this.append({ t: 'retract', entryId: rec.entryId, ...(why ? { why } : {}) })
    return replacement ? this.report({ ...replacement, thingId: replacement.thingId ?? rec.s.thingId }) : undefined
  }

  async putRoom(room: Room): Promise<void> { await this.append({ t: 'room', room }) }
  async removeRoom(id: string): Promise<void> { const r = roomNow(this.st.rooms.get(id)); if (r) await this.append({ t: 'room', room: r, gone: true }) }
  async putAnchor(anchor: Anchor): Promise<void> { await this.append({ t: 'anchor', anchor }) }
  async removeAnchor(id: string): Promise<void> { const a = this.st.anchors.get(id); if (a) await this.append({ t: 'anchor', anchor: a.anchor, gone: true }) }
  async putCamera(c: { id?: string; name: string; roomId?: string; hostId?: string }): Promise<Camera> {
    const camera: Camera = { id: c.id ?? newId(), name: c.name, hostId: c.hostId ?? this.me.id, ...(c.roomId ? { roomId: c.roomId } : {}) }
    await this.append({ t: 'camera', camera })
    return camera
  }
  async removeCamera(id: string): Promise<void> { const c = this.st.cameras.get(id); if (c) await this.append({ t: 'camera', camera: c.camera, gone: true }) }
  async putKeyframe(k: Omit<Keyframe, 'picture' | 'id'> & { id?: string; picture: Blob | Uint8Array | string }): Promise<Keyframe> {
    const keyframe: Keyframe = { ...k, id: k.id ?? newId(), picture: (await this.keepPicture(k.picture))! }
    await this.append({ t: 'keyframe', keyframe })
    return keyframe
  }
  async removeKeyframe(id: string): Promise<void> { const k = this.st.keyframes.get(id); if (k) await this.append({ t: 'keyframe', keyframe: k.keyframe, gone: true }) }
  /** `mesh.blob` and `cloud` are bytes (kept as pictures are) or ids; `null` removes. */
  async setScan(s: { mesh?: (Omit<NonNullable<Scan['mesh']>, 'blob'> & { blob: Blob | Uint8Array | string }) | null; cloud?: Blob | Uint8Array | string | null }): Promise<void> {
    const body: Body = { t: 'scan' }
    if (s.mesh !== undefined) body.mesh = s.mesh === null ? null : { ...s.mesh, blob: (await this.keepPicture(s.mesh.blob, 'model/' + s.mesh.kind))! }
    if (s.cloud !== undefined) body.cloud = s.cloud === null ? null : (await this.keepPicture(s.cloud, 'application/octet-stream'))!
    await this.append(body)
  }

  // ---------------------------------------------------------------- letting entries in

  /** Entries from another device or a file. Each is checked (id, signature, author in the circle); what fails is left out. Never loses or changes what is here. */
  async ingest(entries: Entry[], from: string): Promise<Row[]> {
    return this.queue(async () => {
      const now = this.now()
      const fresh: Row[] = []
      const rows = new Map(this.rows)
      let st = this.st
      const todo = entries.filter((e) => e && typeof e.id === 'string' && !rows.has(e.id))
      const admin = todo.filter((e) => ADMIN.has(e.b?.t)).sort((a, b) => effOf(a) - effOf(b))
      const rest = todo.filter((e) => !ADMIN.has(e.b?.t))
      const keyOf = (e: Entry): MemberCard | undefined => cardNow(st.members.get(e.a))
      const take = async (e: Entry): Promise<boolean> => {
        try {
          if (e.h !== this.id || canon(e).length > MAX_ENTRY || !KINDS.has(e.b?.t)) return false
          const card = keyOf(e)
          if (!card || !(await checkEntry(e, card.sign))) return false
          if (e.b.t === 'member' && !(await checkCard(e.b.card))) return false
          // An author whose access has ended cannot hand in new entries themselves; another member may still pass on what they got in time.
          if (from === e.a && from !== this.me.id && !active(st.members.get(e.a), now)) return false
          const row: Row = { id: e.id, e, rx: now }
          rows.set(e.id, row)
          fresh.push(row)
          return true
        } catch { return false }
      }
      for (const e of admin) if (await take(e)) st = build(this.id, rows.values())
      let any = false
      for (const e of rest) any = (await take(e)) || any
      if (fresh.length === 0) return []
      if (any) st = build(this.id, rows.values())
      await this.store.addEntries(this.id, fresh)
      const wasIn = !!active(this.st.members.get(this.me.id), now)
      this.rows = rows
      this.changed(st, fresh)
      await this.afterAdmin(wasIn)
      return fresh
    })
  }

  private async afterAdmin(wasIn: boolean): Promise<void> {
    const ep = this.st.epoch
    if (ep && ep.n > this.epochN) {
      const mine = ep.sealed[this.me.id]
      if (mine) {
        try {
          const next = await openSealed(this.me, mine, 'ls1 epoch ' + this.id + ep.n)
          this.oldSecrets = [b64(this.secret), ...this.oldSecrets].slice(0, 2)
          this.oldSince = [this.now(), ...this.oldSince].slice(0, 2)
          this.secret = next
          await this.store.set(this.id, 'oldSecrets', this.oldSecrets)
          await this.store.set(this.id, 'oldSince', this.oldSince)
          this.epochN = ep.n
          await this.store.set(this.id, 'secret', b64(this.secret))
          await this.store.set(this.id, 'epoch', ep.n)
          this.emit('epoch')
          for (const s of this.sessions) s.moved()
        } catch { /* not for us after all */ }
      }
    }
    if (wasIn && !active(this.st.members.get(this.me.id), this.now())) { this.stopAll(); this.emit('revoked') }
  }

  /** Notices for this device's member about their own things (who, when; not where). Checked before they are kept.
   *  `from`: the member whose device handed them in. A notice hides the place, so nobody can check it against the rooms:
   *  from a guest it counts only for a thing given to that guest, and a time in this device's future is cut down to now. */
  async takeStubs(stubs: SignedStub[], from: string): Promise<void> {
    let any = false
    const now = this.now()
    const giver = active(this.st.members.get(from), now)
    if (!giver) return
    for (const given of Array.isArray(stubs) ? stubs : []) {
      const card = this.card(given?.stub?.a)
      if (!card || given.stub.h !== this.id || !(await checkStub(given, card.sign))) continue
      if (this.st.things.get(given.stub.thingId)?.thing.ownerId !== this.me.id) continue
      if (giver.rights === 'guest' && !giver.things?.includes(given.stub.thingId)) continue
      const s: SignedStub = { stub: given.stub, ss: given.ss }
      const latest = Math.max(this.st.maxEff, now)
      if (stubOrder(s) > latest + CLOCK_SLACK) s.top = Math.max(this.st.maxEff + 1, now)
      const old = this.stubs.findIndex((x) => x.stub.thingId === s.stub.thingId)
      if (old >= 0) { if (stubOrder(this.stubs[old]!) >= stubOrder(s)) continue; this.stubs.splice(old, 1) }
      this.stubs.push(s)
      any = true
    }
    if (!any) return
    await this.store.set(this.id, 'stubs', this.stubs)
    this.version++
    this.viewCache.clear()
    this.emit('change')
  }

  /** What another member's device should be told about their own things that lie where they may not look. */
  async stubsFor(memberId: string): Promise<SignedStub[]> {
    const out: SignedStub[] = []
    for (const rec of hiddenFromOwner(this.st, memberId, this.now())) {
      const stub = await stubOf(rec.e)
      if (stub && rec.e.ss) out.push({ stub, ss: rec.e.ss })
    }
    return out
  }

  /** The entries `memberId` may have, as rows. The only way entries leave this device. */
  rowsFor(memberId: string): Row[] { return this.visibleRows(memberId) }
  hasRow(id: string): boolean { return this.rows.has(id) }
  getRow(id: string): Row | undefined { return this.rows.get(id) }
  allRows(): Iterable<Row> { return this.rows.values() }

  /** Pictures named by entries on this device that are not here (yet). */
  async missingPictures(): Promise<string[]> {
    const out: string[] = []
    for (const id of picturesOf(this.rows.values())) if (!(await this.store.hasBlob(this.id, id))) out.push(id)
    return out
  }
  async pictureBytesFor(id: string, memberId: string): Promise<{ bytes: Uint8Array; type: string } | undefined> {
    if (!picturesOf(this.visibleRows(memberId)).has(id)) return undefined
    return this.store.getBlob(this.id, id)
  }
  async takePicture(id: string, bytes: Uint8Array, type: string): Promise<boolean> {
    if (!picturesOf(this.rows.values()).has(id)) return false
    if (b64(await sha256(bytes)) !== id) return false
    try { await this.store.putBlob(this.id, bytes, type, this.now()) } catch (e) {
      if (e instanceof StoreFull) { this.emit('full', e); return false }
      throw e
    }
    this.emit('change')
    return true
  }

  // ---------------------------------------------------------------- the circle

  members(asker?: string): Member[] { return this.view(asker).members }

  private mustBeOwner(): void { if (this.member?.rights !== 'owner') throw new Error('only an owner of this house can do that') }

  /** A link (and the same text for a QR code) that lets one device join. The secret sits after the #, which browsers do not send to servers. */
  async invite(o: InviteOptions, base?: string): Promise<Invite> {
    this.mustBeOwner()
    const secret = b64(random(32))
    const expires = this.now() + (o.validMs ?? 24 * 3600_000)
    const list = (await this.store.get<InviteRec[]>(this.id, 'invites')) ?? []
    list.push({ ...o, secret, expires })
    await this.store.set(this.id, 'invites', list.filter((i) => i.expires > this.now() - 7 * 24 * 3600_000))
    this.emit('invites')
    const code = JOIN_CODE + b64(utf8(JSON.stringify({ h: this.id, s: secret, x: expires } satisfies ParsedInvite)))
    const loc = (globalThis as { location?: { origin: string; pathname: string } }).location
    return { link: (base ?? (loc ? loc.origin + loc.pathname : '')) + '#join=' + code, code, expires }
  }
  async openInvites(): Promise<ParsedInvite[]> {
    const list = (await this.store.get<InviteRec[]>(this.id, 'invites')) ?? []
    return list.filter((i) => !i.used && i.expires > this.now()).map((i) => ({ h: this.id, s: i.secret, x: i.expires }))
  }

  /** The owner's side of joining: checks a request, asks the person, admits the member and returns the welcome for them. */
  async admit(request: Uint8Array, confirm: (ask: JoinAsk) => Promise<boolean>): Promise<Uint8Array | undefined> {
    this.mustBeOwner()
    const list = (await this.store.get<InviteRec[]>(this.id, 'invites')) ?? []
    for (const inv of list) {
      if (inv.used || inv.expires <= this.now()) continue
      const parsed: ParsedInvite = { h: this.id, s: inv.secret, x: inv.expires }
      const key = await joinKey(parsed)
      let ask: { card: MemberCard }
      try { ask = JSON.parse(new TextDecoder().decode(await aesOpen(key, request, utf8('join')))) as { card: MemberCard } } catch { continue }
      if (!(await checkCard(ask.card)) || this.st.members.has(ask.card.id)) return undefined
      const code = await sayCode(inv.secret, ask.card.sign.key)
      if (!(await confirm({ name: ask.card.name, code, rights: inv.rights }))) return undefined
      const card: MemberCard = {
        id: ask.card.id, name: ask.card.name.slice(0, 80), colour: String(ask.card.colour).slice(0, 20), sign: ask.card.sign, box: ask.card.box, rights: inv.rights,
        ...(inv.until !== undefined ? { until: inv.until } : {}), ...(inv.rights === 'guest' ? { rooms: inv.rooms ?? [], things: inv.things ?? [] } : {}),
      }
      await this.append({ t: 'member', card })
      inv.used = card.id
      await this.store.set(this.id, 'invites', list)
      // The welcome carries the circle's secret: it is sealed for the new member's own key, so that somebody else who saw the link cannot read it.
      const welcome = await sealTo(card.box, utf8(JSON.stringify({ entries: this.adminEntries(), secret: b64(this.secret), epoch: this.epochN })), 'ls1 welcome ' + this.id)
      return utf8(JSON.stringify(welcome))
    }
    return undefined
  }

  /** Owner: change a member's rights, end date, name, or what a guest may see. */
  async setMember(memberId: string, change: Partial<Pick<MemberCard, 'rights' | 'until' | 'rooms' | 'things' | 'name' | 'colour'>> & { until?: number | undefined }): Promise<void> {
    this.mustBeOwner()
    const old = this.card(memberId)
    if (!old) throw new Error('no such member')
    const card: MemberCard = { ...old, ...change }
    if ('until' in change && change.until === undefined) delete card.until
    if (card.rights !== 'guest') { delete card.rooms; delete card.things }
    await this.append({ t: 'member', card, ...this.keepFor(old, card) })
  }

  /** For a guest whose card changes: the reports of theirs on this device that the new card would not allow. They stay
   *  (they were allowed when written); any other such report that turns up later with an old date is refused by everybody. */
  private keepFor(old: MemberCard, card: MemberCard): { keep?: string[] } {
    if (old.rights !== 'guest' || card.rights !== 'guest') return {}
    const keep: string[] = []
    const before = new Map<string, SRec[]>()
    for (const r of [...this.st.sightings].sort((a, b) => a.eff - b.eff || (a.entryId < b.entryId ? -1 : 1))) {
      const earlier = before.get(r.s.thingId) ?? []
      if (r.e.a === old.id && !guestLeans(card, r.s, r.rooms, earlier)) keep.push(r.entryId)
      earlier.push(r)
      before.set(r.s.thingId, earlier)
    }
    return { keep }
  }

  /** Owner: the rooms a guest may know, all of them at once (`[]` closes every room). This is the one call that changes
   *  a guest's rooms: it writes the guest's list, and where a room is kept for named people (`onlyFor`) it adds or
   *  removes the guest there too, because the gate asks for both. Members and owners have no list: for them set the room's `onlyFor`. */
  async setGuestRooms(memberId: string, roomIds: string[]): Promise<void> {
    this.mustBeOwner()
    const old = this.card(memberId)
    if (!old) throw new Error('no such member')
    if (old.rights !== 'guest') throw new Error('only a guest has a list of rooms; for a member, set who the room is for')
    const want = [...new Set(roomIds)]
    for (const id of want) if (!roomNow(this.st.rooms.get(id))) throw new Error('no such room')
    for (const versions of [...this.st.rooms.values()]) {
      const r = roomNow(versions)
      if (!r?.onlyFor) continue
      const named = r.onlyFor.includes(memberId)
      if (want.includes(r.id) && !named) await this.append({ t: 'room', room: { ...r, onlyFor: [...r.onlyFor, memberId] } })
      else if (!want.includes(r.id) && named) await this.append({ t: 'room', room: { ...r, onlyFor: r.onlyFor.filter((x) => x !== memberId) } })
    }
    const card: MemberCard = { ...old, rooms: want }
    await this.append({ t: 'member', card, ...this.keepFor(old, card) })
  }

  /** Takes a member's access away, and moves the circle to a new secret so that the removed device cannot find the others any more.
   *  What that device already received stays on it: that cannot be called back, and the app must say so. */
  async revoke(memberId: string): Promise<void> {
    if (memberId !== this.me.id) this.mustBeOwner()
    const keep = [...this.rows.values()].filter((r) => r.e.a === memberId && !this.st.refused.has(r.id)).map((r) => r.id)
    await this.append({ t: 'revoke', memberId, keep })
    for (const s of this.sessions) s.dropMember(memberId)
    if (memberId === this.me.id) { await Promise.all([...this.sessions].map((s) => s.idle())); this.stopAll(); this.emit('revoked'); return }
    await this.newSecret()
  }
  /** This device's member leaves the circle. The copy on this device stays until `deleteHouse`. */
  leave(): Promise<void> { return this.revoke(this.me.id) }

  /** Owner: a new secret for finding each other, sealed for every member who is still in. */
  async newSecret(): Promise<void> {
    this.mustBeOwner()
    const n = Math.max(this.epochN, this.st.epoch?.n ?? 0) + 1
    const secret = random(32)
    const sealed: Record<string, Sealed> = {}
    for (const m of this.st.members.values()) {
      const c = active(m, this.now())
      if (c) sealed[c.id] = await sealTo(c.box, secret, 'ls1 epoch ' + this.id + n)
    }
    await this.append({ t: 'epoch', n, sealed })
    // Tell the devices that are connected now, over the old meeting place, before moving on.
    await this.afterAdmin(true)
  }

  /** Where this circle's devices meet: made from the secret, so a relay sees only a random-looking name.
   *  The first is the current place. The others are the places before the last changes of secret: there this device
   *  does not say who it is, only tells a proven, current member who was away where the circle went, and sends
   *  nothing else. It stops going there `OLD_PLACE_MS` after the change. */
  async meetings(): Promise<{ topic: string; password: string }[]> {
    const out: { topic: string; password: string }[] = []
    const now = this.now()
    const old = this.oldSecrets.filter((_, i) => now - (this.oldSince[i] ?? now) < OLD_PLACE_MS)
    for (const s of [this.secret, ...old.map(unb64)]) {
      out.push({ topic: 'c' + b64(await hmac(s, utf8('ls1 room'))).slice(0, 30), password: b64(await hmac(s, utf8('ls1 pass'))) })
    }
    return out
  }
  /** The entries about the circle itself (who is in, who was removed, the changes of secret). Every member has all of them. */
  adminEntries(): Entry[] { return [...this.rows.values()].filter((r) => ADMIN.has(r.e.b.t)).map((r) => r.e) }
  /** Stops every connection of this house on this device. */
  stopAll(): void { for (const s of [...this.sessions]) s.stop() }

  /** The joiner's side: takes the owner's welcome, checks every entry in it, and keeps the house on this device. */
  static async adopt(store: Store, me: Identity, inv: ParsedInvite, welcome: Uint8Array, now: () => number): Promise<House> {
    let w: { entries: Entry[]; secret: string; epoch: number }
    try { w = JSON.parse(new TextDecoder().decode(await openSealed(me, JSON.parse(new TextDecoder().decode(welcome)) as Sealed, 'ls1 welcome ' + inv.h))) as typeof w } catch { throw new Error('the answer to the invitation could not be read') }
    const genesis = w.entries.find((e) => e.id === inv.h)
    if (!genesis || genesis.b.t !== 'genesis' || !(await checkCard(genesis.b.founder)) || !(await checkEntry(genesis, genesis.b.founder.sign))) throw new Error('the answer does not belong to the house of the invitation')
    if (await store.get(inv.h, 'identity')) throw new Error('this device is already in that house')
    const at = now()
    await store.putHouse({ id: inv.h, name: genesis.b.house.name, ...(genesis.b.house.demo ? { demo: true } : {}), addedAt: at })
    await store.set(inv.h, 'identity', me)
    await store.set(inv.h, 'secret', w.secret)
    await store.set(inv.h, 'epoch', w.epoch)
    await store.addEntries(inv.h, [{ id: genesis.id, e: genesis, rx: at }])
    const h = await House.load(store, inv.h, now)
    await h.ingest(w.entries, genesis.a)
    if (!h.member) { await store.deleteHouse(inv.h); throw new Error('the owner did not let this device in') }
    return h
  }

  // ---------------------------------------------------------------- sync

  /** Starts syncing with whoever of the circle is reachable over this transport. Several transports may run at once. */
  connect(transport: Transport, opts: SessionOptions = {}): Session {
    const s = new Session(this, transport, opts)
    this.sessions.add(s)
    s.onStop(() => this.sessions.delete(s))
    return s
  }

  // ---------------------------------------------------------------- files: the way that always works

  /** An encrypted file with everything `memberId` may have. Only their device can open it. Send it any way you like. */
  async exportFor(memberId: string): Promise<Blob> {
    const card = active(this.st.members.get(memberId), this.now())
    if (!card) throw new Error('not a member of this house')
    const rows = this.visibleRows(memberId)
    const blobs: Bundle['blobs'] = []
    const infos = new Map((await this.store.blobs(this.id)).map((b) => [b.id, b]))
    for (const id of picturesOf(rows)) {
      const info = infos.get(id)
      const b = info && (await this.store.getBlob(this.id, id))
      if (info && b) blobs.push({ info, bytes: b.bytes })
    }
    const key = random(32)
    const sealedKey = await sealTo(card.box, key, 'ls1 file ' + this.id)
    const sig = await sign(this.me, utf8('ls1f:' + canon({ h: this.id, to: memberId, key: sealedKey })))
    const file = await sealBundle({ entries: rows.map((r) => r.e as unknown as Bundle['entries'][number]), extra: { stubs: await this.stubsFor(memberId) }, blobs },
      key, { kind: 'for-member', h: this.id, to: memberId, from: this.me.id, key: sealedKey, sig })
    return new Blob([file], { type: 'application/octet-stream' })
  }

  /** Takes in a file made by `exportFor` for this device. Merges; never loses entries. Returns how many entries and pictures were new. */
  async importFrom(file: Blob | Uint8Array): Promise<{ entries: number; pictures: number }> {
    const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer())
    const { header } = readHeader(bytes)
    if (header.kind !== 'for-member') throw new BadFile('this file is a backup: restore it from the list of houses')
    if (header.h !== this.id) throw new BadFile('this file belongs to another house')
    if (header.to !== this.me.id) throw new BadFile('this file was made for another member')
    const from = String(header.from)
    const sealedKey = header.key as Sealed
    let key: Uint8Array
    try { key = await openSealed(this.me, sealedKey, 'ls1 file ' + this.id) } catch { throw new BadFile('this file cannot be opened on this device') }
    const bundle = await openBundle(bytes, key)
    const entries = bundle.entries as unknown as Entry[]
    // The sender may be new to this device: let the entries about the circle in first, then check who signed the file.
    const freshAdmin = await this.ingest(entries.filter((e) => ADMIN.has(e.b?.t)), from)
    const sender = active(this.st.members.get(from), this.now())
    if (!sender || !(await verify(sender.sign, String(header.sig), utf8('ls1f:' + canon({ h: this.id, to: this.me.id, key: sealedKey }))))) throw new BadFile('the file was not made by a member of this house')
    const fresh = await this.ingest(entries, from)
    let pictures = 0
    for (const b of bundle.blobs) if (!(await this.store.hasBlob(this.id, b.info.id)) && (await this.takePicture(b.info.id, b.bytes, b.info.type))) pictures++
    const extra = bundle.extra as { stubs?: SignedStub[] } | undefined
    if (extra?.stubs) await this.takeStubs(extra.stubs, from)
    return { entries: freshAdmin.length + fresh.length, pictures }
  }

  /** Everything of this house on this device, this device's keys included, under a passphrase. For the owner's own safekeeping. */
  async backup(passphrase: string, rounds?: number): Promise<Blob> {
    const infos = await this.store.blobs(this.id)
    const blobs: Bundle['blobs'] = []
    for (const info of infos) { const b = await this.store.getBlob(this.id, info.id); if (b) blobs.push({ info, bytes: b.bytes }) }
    const bundle: Bundle = {
      house: { id: this.id, name: this.st.name, ...(this.st.demo ? { demo: true } : {}), addedAt: this.rows.get(this.id)?.rx ?? 0 },
      entries: [...this.rows.values()] as unknown as Bundle['entries'],
      kv: { identity: this.me, secret: b64(this.secret), epoch: this.epochN, oldSecrets: this.oldSecrets, oldSince: this.oldSince, stubs: this.stubs }, blobs,
    }
    return new Blob([await sealWithPassphrase(bundle, passphrase, rounds)], { type: 'application/octet-stream' })
  }

  // ---------------------------------------------------------------- room on the disk

  /** Frees at least `bytes` by dropping pictures nobody needs to find a thing: first those of withdrawn sightings, then those of
   *  sightings that a newer sighting of the same thing replaced, oldest first. Entries stay; a dropped picture can come back from
   *  another device. Pictures of things, the scan, and the newest picture of each thing are never dropped. Returns bytes freed. */
  async makeRoom(bytes: number): Promise<number> {
    const infos = new Map((await this.store.blobs(this.id)).map((b) => [b.id, b]))
    const newest = new Set<string>()
    const keep = new Set<string>()
    for (const row of this.rows.values()) { const b = row.e.b; if (b.t !== 'sighting') for (const id of picturesOf([row])) keep.add(id) }
    const order: string[] = []
    const old: string[] = []
    for (let i = this.st.sightings.length - 1; i >= 0; i--) {
      const r = this.st.sightings[i]!
      const p = r.s.picture
      if (!p) continue
      if (r.retracted) order.push(p)
      else if (!newest.has(r.s.thingId)) { newest.add(r.s.thingId); keep.add(p) } else old.unshift(p)
    }
    let freed = 0
    for (const id of [...order, ...old]) {
      if (freed >= bytes) break
      const info = infos.get(id)
      if (!info || keep.has(id)) continue
      await this.store.deleteBlob(this.id, id)
      infos.delete(id)
      freed += info.size
    }
    if (freed) this.emit('change')
    return freed
  }
}

/** The joiner's side: the sealed request for an invitation, and the code to compare aloud with the owner. */
export async function joinRequest(inv: ParsedInvite, me: Identity, who: { name: string; colour: string }): Promise<{ request: Uint8Array; code: string }> {
  const card: MemberCard = { id: me.id, name: who.name, colour: who.colour, rights: 'guest', sign: me.sign, box: me.box }
  return { request: await aesSeal(await joinKey(inv), utf8(JSON.stringify({ card })), utf8('join')), code: await sayCode(inv.s, me.sign.key) }
}
