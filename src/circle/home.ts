// The houses on this device.

import type { Member } from '../model'
import type { Bundle, HouseRow, Store, StoreOptions, Usage } from '../store'
import { BadFile, openStore, openWithPassphrase, readHeader } from '../store'
import type { Row } from './entries'
import { House, inviteMeeting, joinRequest, parseInvite } from './house'
import type { Alg, Identity } from './keys'
import { makeIdentity } from './keys'
import { knock } from './sync'
import type { Transport } from './transport'

export interface HomeOptions extends StoreOptions {
  /** An open store, instead of opening one (tests). */
  store?: Store
  /** This device's clock (tests give each simulated device its own). */
  now?: () => number
  /** Force a key family for new keys (tests of the P-256 fallback). Default: the best this browser can do. */
  alg?: Alg
}
export interface HouseListing extends HouseRow { me?: Member }

export class Home {
  private open_ = new Map<string, Promise<House>>()
  constructor(readonly store: Store, readonly now: () => number, private readonly alg?: Alg) {}

  async createHouse(opts: { name: string; me: { name: string; colour: string }; demo?: boolean }): Promise<House> {
    const house = await House.found(this.store, await makeIdentity(this.alg), opts, this.now)
    this.open_.set(house.id, Promise.resolve(house))
    return house
  }

  open(houseId: string): Promise<House> {
    let h = this.open_.get(houseId)
    if (!h) {
      h = House.load(this.store, houseId, this.now)
      this.open_.set(houseId, h)
      h.catch(() => this.open_.delete(houseId))
    }
    return h
  }

  async houses(): Promise<HouseListing[]> {
    const out: HouseListing[] = []
    for (const row of await this.store.houses()) {
      let me: Member | undefined
      try { me = (await this.open(row.id)).member } catch { /* listed without a member */ }
      out.push({ ...row, ...(me ? { me } : {}) })
    }
    return out
  }

  /** For good: the entries, the pictures and this device's keys for that house. Other devices keep their copies. */
  async deleteHouse(houseId: string): Promise<void> {
    const h = this.open_.get(houseId)
    this.open_.delete(houseId)
    if (h) { try { (await h).stopAll() } catch { /* was not open */ } }
    await this.store.deleteHouse(houseId)
  }

  /** Answers an invitation (link, or the text of its QR code). Resolves once the owner said yes.
   *  `onCode`: the six digits to show while waiting; the owner sees the same and should hear them from the joiner. */
  async join(linkOrCode: string, me: { name: string; colour: string }, transport: Transport, opts: { onCode?: (code: string) => void; waitMs?: number } = {}): Promise<House> {
    const inv = parseInvite(linkOrCode)
    if (inv.x < this.now()) throw new Error('this invitation is no longer valid; ask for a new one')
    if (await this.store.get(inv.h, 'identity')) throw new Error('this device is already in that house')
    const identity = await makeIdentity(this.alg)
    const { request, code } = await joinRequest(inv, identity, me)
    opts.onCode?.(code)
    const welcome = await knock(transport, await inviteMeeting(inv), request, opts.waitMs ?? 10 * 60_000)
    const house = await House.adopt(this.store, identity, inv, welcome, this.now)
    house.joinCode = code
    this.open_.set(house.id, Promise.resolve(house))
    return house
  }

  async backup(houseId: string, passphrase: string, rounds?: number): Promise<Blob> { return (await this.open(houseId)).backup(passphrase, rounds) }

  /** Brings a backup onto this device. If the house is already here, the backup's entries and pictures are added to it
   *  and this device keeps its own keys; nothing that is here is lost. */
  async restore(file: Blob | Uint8Array, passphrase: string): Promise<House> {
    const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer())
    if (readHeader(bytes).header.kind !== 'backup') throw new BadFile('this file was made for one member: open the house and import it there')
    const bundle: Bundle = await openWithPassphrase(bytes, passphrase)
    const row = bundle.house
    const kv = bundle.kv as { identity?: Identity; secret?: string; epoch?: number; oldSecrets?: string[]; oldSince?: number[]; stubs?: unknown } | undefined
    if (!row || !kv?.identity) throw new BadFile('this backup holds no house')
    const here = !!(await this.store.get(row.id, 'identity'))
    if (!here) {
      await this.store.putHouse(row)
      await this.store.set(row.id, 'identity', kv.identity)
      await this.store.set(row.id, 'secret', kv.secret ?? '')
      await this.store.set(row.id, 'epoch', kv.epoch ?? 0)
      await this.store.set(row.id, 'oldSecrets', kv.oldSecrets ?? [])
      if (Array.isArray(kv.oldSince)) await this.store.set(row.id, 'oldSince', kv.oldSince)
      await this.store.set(row.id, 'stubs', kv.stubs ?? [])
      await this.store.addEntries(row.id, bundle.entries as Row[])
    }
    const old = this.open_.get(row.id)
    if (here && old) {
      const house = await old
      await house.ingest((bundle.entries as Row[]).map((r) => r.e), house.myId)
      for (const b of bundle.blobs) if (!(await this.store.hasBlob(row.id, b.info.id))) await house.takePicture(b.info.id, b.bytes, b.info.type)
      return house
    }
    this.open_.delete(row.id)
    const house = await this.open(row.id)
    if (here) await house.ingest((bundle.entries as Row[]).map((r) => r.e), house.myId)
    for (const b of bundle.blobs) if (!(await this.store.hasBlob(row.id, b.info.id))) await house.takePicture(b.info.id, b.bytes, b.info.type)
    return house
  }

  usage(): Promise<Usage> { return this.store.usage() }
  /** Asks the browser not to clear this site's data when the disk gets tight. */
  askToKeep(): Promise<boolean> { return this.store.askToKeep() }
  close(): void { for (const h of this.open_.values()) void h.then((x) => x.stopAll()).catch(() => undefined); this.open_.clear(); this.store.close() }
}

export async function openHome(opts: HomeOptions = {}): Promise<Home> {
  return new Home(opts.store ?? (await openStore(opts)), opts.now ?? (() => Date.now()), opts.alg)
}
