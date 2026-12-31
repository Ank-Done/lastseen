// Two devices of one circle bring their logs together. No server of ours: a transport finds the other device and
// carries bytes; everything in those bytes is encrypted for that one device and checked on arrival.
//
// One link, step by step:
//   1. hi      (in clear)  member id, a one-time P-256 key, a nonce. At a meeting place the circle has left, no member id.
//   2. auth    (sealed)    a signature with the member's long-term key over both one-time keys and the other's nonce.
//                          From here every message is AES-256-GCM under keys only these two devices have.
//   3. admin               the entries about the circle (members, removals, changes of secret). Sent only to a proven member.
//   4. have / want / entries, stubs, wantblob / blob: the content, cut down by the gate for the member at the other end.
// A device never sends an entry the member at the other end may not see. That, not a hidden field, is the privacy.

import type { Member } from '../model'
import { b64, canon, concat, random, text, unb64, utf8 } from '../store/bytes'
import type { Entry, Row, SignedStub } from './entries'
import { ADMIN } from './entries'
import { asMember } from './gate'
import type { House, JoinAsk, ParsedInvite } from './house'
import { inviteMeeting } from './house'
import type { OneTime, PubKey } from './keys'
import { aesOpen, aesSeal, hkdf, oneTimeKey, sharedSecret, sign, verify } from './keys'
import { active } from './state'
import type { Channel, Transport } from './transport'

export interface SessionOptions {
  /** Owner only: called when somebody answers an invitation. Show the name and the code; resolve true to let them in. Without it nobody can join through this connection. */
  confirmJoin?: (ask: JoinAsk) => Promise<boolean>
}

const HI = 0, SEALED = 1, JOIN = 2, WELCOME = 3
const ENTRY_BATCH_BYTES = 180_000
const ID_BATCH = 1500
const BLOB_CHUNK = 45_000

type Msg =
  | { t: 'auth'; m: string; sig: string }
  | { t: 'admin'; entries: Entry[] }
  | { t: 'have'; ids: string[] }
  | { t: 'want'; ids: string[] }
  | { t: 'entries'; entries: Entry[] }
  | { t: 'stubs'; stubs: SignedStub[] }
  | { t: 'wantblob'; id: string }
  | { t: 'blob'; id: string; type: string; i: number; n: number; d: string }

interface Link {
  ch: Channel; peer: string
  /** The current meeting place carries everything; an old one only tells late members where the circle went. */
  full: boolean
  eph: OneTime; nonce: string
  theirs?: { m: string; e: PubKey; n: string }
  send?: Uint8Array; recv?: Uint8Array
  /** Their auth message, kept until we know their card. */
  pending?: { m: string; sig: string }
  member?: string
  sentAuth: boolean
  /** Entry ids the other end is known to have. */
  known: Set<string>
  /** Entry ids we have named to the other end (`have`); it asks for those it lacks. */
  offered: Set<string>
  asked: Set<string>
  parts: Map<string, { type: string; n: number; got: Map<number, Uint8Array> }>
}

const frame = (kind: number, body: Uint8Array): Uint8Array => concat(new Uint8Array([kind]), body)

export class Session {
  private channels: { ch: Channel; full: boolean; topic: string }[] = []
  private invites = new Map<string, { ch: Channel; inv: ParsedInvite }>()
  private links = new Map<string, Link>()
  private chain: Promise<unknown> = Promise.resolve()
  private stopped = false
  private stops: (() => void)[] = []
  private offs: (() => void)[] = []
  private full = false
  private tracker?: (p: Promise<unknown>) => void

  constructor(private readonly house: House, private readonly transport: Transport, private readonly opts: SessionOptions = {}) {
    this.offs.push(house.on('invites', () => this.run(() => this.watchInvites())))
    this.run(async () => { await this.joinAll(); await this.watchInvites() })
  }

  /** The members of the circle whose devices are connected and proven right now. */
  peers(): Member[] {
    const ids = new Set<string>()
    for (const l of this.links.values()) if (l.member && l.full) ids.add(l.member)
    return [...ids].map((id) => this.house.card(id)).filter((c) => !!c).map((c) => asMember(c!))
  }

  /** Resolves when everything this session has begun is done. Tests use it; the app does not need it. */
  idle(): Promise<void> { return this.chain.then(() => undefined) }

  onStop(cb: () => void): void { this.stops.push(cb) }
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    for (const off of this.offs) off()
    for (const c of this.channels) c.ch.leave()
    for (const i of this.invites.values()) i.ch.leave()
    this.channels = []
    this.invites.clear()
    this.links.clear()
    for (const cb of this.stops) cb()
    this.house.emit('peers', [])
  }

  // ---- called by the house

  /** New entries on this device: pass on what each connected member may see, and name what they opened. */
  fresh(rows: Row[]): void {
    if (this.stopped) return
    this.run(async () => {
      for (const l of [...this.links.values()]) {
        if (!l.member) { await this.tryAuth(l); continue }
        // Somebody whose access ended is told so (the entries about the circle), and nothing else from then on.
        if (!active(this.house.state.members.get(l.member), this.house.now())) { await this.sendAdmin(l); this.drop(l); continue }
        if (!l.full) { await this.sendAdmin(l); continue }
        await this.sendAdmin(l)
        // The new entries go at once. Any new entry can also open older ones: a first sighting in a room a guest may
        // see makes the thing itself known to that guest, a room or a thing is opened to somebody, a report arrives
        // that a guest's "I took it" leans on. So everything this member may have and was not told of yet is named too.
        const may = this.house.rowsFor(l.member)
        const ok = new Set(may.map((r) => r.id))
        await this.sendEntries(l, rows.filter((r) => ok.has(r.id) && !l.known.has(r.id)).map((r) => r.e))
        await this.sendHave(l, may)
        await this.sendStubs(l)
        await this.askPictures(l)
      }
    })
  }
  dropMember(memberId: string): void { this.run(async () => { for (const l of [...this.links.values()]) if (l.member === memberId) this.drop(l) }) }
  /** The circle has a new secret: go to the new meeting place (after what is under way has been sent). */
  moved(): void { this.run(async () => { for (const c of this.channels) c.ch.leave(); this.channels = []; this.links.clear(); await this.joinAll(); this.house.emit('peers', this.peers()) }) }

  // ---- plumbing

  private run(work: () => Promise<void>): void {
    const next = this.chain.then(async () => { if (!this.stopped) await work() }).catch(() => undefined)
    this.chain = next
    this.tracker?.(next)
  }

  private async joinAll(): Promise<void> {
    const places = await this.house.meetings()
    places.forEach((p, i) => {
      const ch = this.transport.join(p.topic, p.password)
      this.tracker ??= ch.busy
      this.tracker?.(this.chain)
      const full = i === 0
      this.channels.push({ ch, full, topic: p.topic })
      ch.onPeer((peer, here) => this.run(async () => {
        const key = p.topic + '|' + peer
        if (!here) { if (this.links.delete(key)) this.house.emit('peers', this.peers()); return }
        if (this.links.has(key)) return
        const l: Link = { ch, peer, full, eph: await oneTimeKey('p256'), nonce: b64(random(16)), sentAuth: false, known: new Set(), offered: new Set(), asked: new Set(), parts: new Map() }
        this.links.set(key, l)
        // Somebody who was removed still knows the places the circle has left. There this device does not say who it is.
        ch.send(peer, frame(HI, utf8(JSON.stringify({ m: full ? this.house.myId : '', e: l.eph.pub, n: l.nonce }))))
      }))
      ch.onMessage((peer, data) => this.run(async () => {
        const l = this.links.get(p.topic + '|' + peer)
        if (l) await this.receive(l, data)
      }))
    })
  }

  private drop(l: Link): void {
    for (const [k, v] of this.links) if (v === l) this.links.delete(k)
    this.house.emit('peers', this.peers())
  }

  private async receive(l: Link, data: Uint8Array): Promise<void> {
    try {
      if (data[0] === HI) {
        if (l.theirs) return
        const hi = JSON.parse(text(data.subarray(1))) as { m: string; e: PubKey; n: string }
        // (Our own hello sent back to us is not another device.)
        if (typeof hi.m !== 'string' || typeof hi.n !== 'string' || hi.e?.alg !== 'p256' || hi.e.key === l.eph.pub.key) return
        l.theirs = hi
        const secret = await sharedSecret(l.eph, hi.e, 'ls1 session ' + this.house.id)
        l.send = await hkdf(secret, utf8(this.house.id), 'from ' + l.eph.pub.key)
        l.recv = await hkdf(secret, utf8(this.house.id), 'from ' + hi.e.key)
        await this.sendAuth(l)
        return
      }
      if (data[0] !== SEALED || !l.recv) return
      const msg = JSON.parse(text(await aesOpen(l.recv, data.subarray(1)))) as Msg
      await this.handle(l, msg)
    } catch { /* not for us, damaged, or not what it claims: ignore it */ }
  }

  private async post(l: Link, msg: Msg): Promise<void> {
    if (!l.send) return
    l.ch.send(l.peer, frame(SEALED, await aesSeal(l.send, utf8(JSON.stringify(msg)))))
  }

  private authText(mine: PubKey, theirs: PubKey, nonce: string): Uint8Array {
    return utf8('ls1a:' + canon({ h: this.house.id, from: mine.key, to: theirs.key, n: nonce }))
  }

  private async sendAuth(l: Link): Promise<void> {
    if (l.sentAuth || !l.theirs) return
    // Somebody who is no longer in the circle says nothing more than the hello.
    if (!this.house.member) return
    // At a place the circle has left, the other end proves itself first; it needs no proof from us to take the entries
    // about the circle, which are signed by the owner. So nobody who merely knows the old place learns who is here.
    if (!l.full) return
    l.sentAuth = true
    await this.post(l, { t: 'auth', m: this.house.myId, sig: await sign(this.house.identity, this.authText(l.eph.pub, l.theirs.e, l.theirs.n)) })
  }

  /** Is the other end who it says, and in the circle now? */
  private async tryAuth(l: Link): Promise<void> {
    if (l.member || !l.pending || !l.theirs) return
    if (l.pending.m !== l.theirs.m) { this.drop(l); return }
    const card = active(this.house.state.members.get(l.pending.m), this.house.now())
    // Unknown here (yet): they may know us and send the entries about the circle; then we look again.
    if (!card) return
    if (!(await verify(card.sign, l.pending.sig, this.authText(l.theirs.e, l.eph.pub, l.nonce)))) { this.drop(l); return }
    l.member = card.id
    l.pending = undefined
    this.house.emit('peers', this.peers())
    await this.sendAdmin(l)
    if (!l.full) return
    await this.sendHave(l)
    await this.sendStubs(l)
  }

  private async sendAdmin(l: Link): Promise<void> {
    const entries = this.house.adminEntries().filter((e) => !l.known.has(e.id))
    if (entries.length === 0) return
    for (const e of entries) l.known.add(e.id)
    await this.post(l, { t: 'admin', entries })
  }

  private async sendHave(l: Link, may: Row[] = l.member ? this.house.rowsFor(l.member) : []): Promise<void> {
    if (!l.member) return
    const ids = may.map((r) => r.id).filter((id) => !l.known.has(id) && !l.offered.has(id))
    for (const id of ids) l.offered.add(id)
    for (let i = 0; i < ids.length; i += ID_BATCH) await this.post(l, { t: 'have', ids: ids.slice(i, i + ID_BATCH) })
  }

  private async sendEntries(l: Link, entries: Entry[]): Promise<void> {
    let batch: Entry[] = []
    let size = 0
    for (const e of entries) {
      const n = JSON.stringify(e).length
      if (batch.length && size + n > ENTRY_BATCH_BYTES) { await this.post(l, { t: 'entries', entries: batch }); batch = []; size = 0 }
      batch.push(e)
      size += n
      l.known.add(e.id)
    }
    if (batch.length) await this.post(l, { t: 'entries', entries: batch })
  }

  private async sendStubs(l: Link): Promise<void> {
    if (!l.member || !l.full) return
    const stubs = await this.house.stubsFor(l.member)
    if (stubs.length) await this.post(l, { t: 'stubs', stubs })
  }

  private async askPictures(l: Link): Promise<void> {
    if (!l.member || !l.full || this.full) return
    for (const id of await this.house.missingPictures()) {
      if (l.asked.has(id)) continue
      l.asked.add(id)
      await this.post(l, { t: 'wantblob', id })
    }
  }

  private async handle(l: Link, msg: Msg): Promise<void> {
    if (msg.t === 'auth') {
      if (l.member || typeof msg.m !== 'string' || typeof msg.sig !== 'string') return
      l.pending = { m: msg.m, sig: msg.sig }
      await this.tryAuth(l)
      return
    }
    if (msg.t === 'admin') {
      // Entries about the circle are signed by owners and checked one by one, so they may come from a peer we cannot place yet.
      const entries = (Array.isArray(msg.entries) ? msg.entries : []).filter((e) => ADMIN.has(e?.b?.t))
      for (const e of entries) l.known.add(e.id)
      await this.house.ingest(entries, l.member ?? l.theirs?.m ?? '')
      await this.sendAuth(l)
      await this.tryAuth(l)
      return
    }
    // Everything else only with a proven member, on the current meeting place.
    if (!l.member || !l.full) return
    if (!active(this.house.state.members.get(l.member), this.house.now())) { this.drop(l); return }
    switch (msg.t) {
      case 'have': {
        const want: string[] = []
        for (const id of msg.ids) { if (typeof id !== 'string') continue; l.known.add(id); if (!this.house.hasRow(id)) want.push(id) }
        if (want.length) await this.post(l, { t: 'want', ids: want })
        return
      }
      case 'want': {
        const ok = new Map(this.house.rowsFor(l.member).map((r) => [r.id, r.e]))
        await this.sendEntries(l, msg.ids.map((id) => ok.get(id)).filter((e): e is Entry => !!e))
        return
      }
      case 'entries': {
        for (const e of msg.entries) if (typeof e?.id === 'string') l.known.add(e.id)
        await this.house.ingest(msg.entries, l.member)
        await this.askPictures(l)
        return
      }
      case 'stubs': await this.house.takeStubs(msg.stubs, l.member); return
      case 'wantblob': {
        const b = await this.house.pictureBytesFor(msg.id, l.member)
        if (!b) return
        const n = Math.max(1, Math.ceil(b.bytes.length / BLOB_CHUNK))
        for (let i = 0; i < n; i++) await this.post(l, { t: 'blob', id: msg.id, type: b.type, i, n, d: b64(b.bytes.subarray(i * BLOB_CHUNK, (i + 1) * BLOB_CHUNK)) })
        return
      }
      case 'blob': {
        if (!l.asked.has(msg.id) || !(msg.n > 0 && msg.n < 4000)) return
        const p = l.parts.get(msg.id) ?? { type: String(msg.type), n: msg.n, got: new Map<number, Uint8Array>() }
        l.parts.set(msg.id, p)
        p.got.set(msg.i, unb64(msg.d))
        if (p.got.size < p.n) return
        l.parts.delete(msg.id)
        const parts: Uint8Array[] = []
        for (let i = 0; i < p.n; i++) parts.push(p.got.get(i) ?? new Uint8Array())
        const off = this.house.on('full', () => { this.full = true })
        try { await this.house.takePicture(msg.id, concat(...parts), p.type) } finally { off() }
        return
      }
      default: return
    }
  }

  // ---- invitations (owner's side)

  private async watchInvites(): Promise<void> {
    const confirm = this.opts.confirmJoin
    if (!confirm || this.house.member?.rights !== 'owner') return
    const open = await this.house.openInvites()
    const keep = new Set(open.map((i) => i.s))
    for (const [s, w] of this.invites) if (!keep.has(s)) { w.ch.leave(); this.invites.delete(s) }
    for (const inv of open) {
      if (this.invites.has(inv.s)) continue
      const place = await inviteMeeting(inv)
      const ch = this.transport.join(place.topic, place.password)
      this.tracker ??= ch.busy
      this.invites.set(inv.s, { ch, inv })
      ch.onPeer(() => undefined)
      ch.onMessage((peer, data) => this.run(async () => {
        if (data[0] !== JOIN) return
        const welcome = await this.house.admit(data.subarray(1), confirm)
        if (!welcome) return
        ch.send(peer, frame(WELCOME, welcome))
        await this.watchInvites()
      }))
    }
  }
}

/** The joiner's side of an invitation: knock, wait for the owner's yes, return the sealed welcome. */
export function knock(transport: Transport, place: { topic: string; password: string }, request: Uint8Array, waitMs: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const ch = transport.join(place.topic, place.password)
    const sent = new Set<string>()
    const timer = setTimeout(() => { ch.leave(); reject(new Error('nobody answered the invitation; the owner has to have the house open and connected')) }, waitMs)
    ch.onPeer((peer, here) => {
      if (!here || sent.has(peer)) return
      sent.add(peer)
      ch.send(peer, frame(JOIN, request))
    })
    ch.onMessage((_peer, data) => {
      if (data[0] !== WELCOME) return
      clearTimeout(timer)
      ch.leave()
      resolve(data.subarray(1))
    })
  })
}
