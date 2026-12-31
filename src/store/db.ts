// The disk: IndexedDB with houses, entries (append-only), pictures as blobs, and small settings per house.
// This file knows nothing about rights or meaning. src/circle decides what an entry says and who may read it.

import { b64, own, sha256 } from './bytes'

/** Thrown when the device (or the limit the person set) has no room for a picture. Entries are never refused for size. */
export class StoreFull extends Error {
  constructor(public readonly needed: number, public readonly free: number) {
    super(`no room on this device: ${needed} bytes needed, ${free} free`)
    this.name = 'StoreFull'
  }
}

export interface HouseRow { id: string; name: string; demo?: boolean; addedAt: number }
/** An entry as the disk sees it: an id and something that can be cloned. Never changed after it was written. */
export interface Row { id: string; [k: string]: unknown }
export interface BlobInfo { id: string; type: string; size: number; at: number }
export interface Usage {
  /** Bytes used and allowed, as far as the browser tells (0 when it does not). */
  used: number; quota: number
  pictures: number; pictureBytes: number
  /** True when the browser promised not to clear this data by itself. */
  persisted: boolean
}

export interface StoreOptions {
  name?: string
  /** For tests: `new IDBFactory()` from fake-indexeddb. */
  indexedDB?: IDBFactory
  /** A limit of the person's own for pictures and scans, in bytes. */
  maxBlobBytes?: number
}

export const SCHEMA_VERSION = 2

/** One step per version. A step only adds or moves; nothing a person stored is dropped by an upgrade. */
const STEPS: Record<number, (db: IDBDatabase, tx: IDBTransaction) => void> = {
  1(db) {
    db.createObjectStore('houses', { keyPath: 'id' })
    db.createObjectStore('entries', { keyPath: ['h', 'id'] })
    db.createObjectStore('blobs', { keyPath: ['h', 'id'] }) // v1 kept the bytes inside this record
    db.createObjectStore('kv', { keyPath: ['h', 'k'] })
  },
  // v2: the bytes of a picture move to their own store, so that listing sizes does not load every picture.
  2(db, tx) {
    const data = db.createObjectStore('blobData', { keyPath: ['h', 'id'] })
    const blobs = tx.objectStore('blobs')
    const cursor = blobs.openCursor()
    cursor.onsuccess = () => {
      const c = cursor.result
      if (!c) return
      const old = c.value as { h: string; id: string; type?: string; data?: ArrayBuffer; at?: number }
      if (old.data) {
        data.put({ h: old.h, id: old.id, data: old.data })
        c.update({ h: old.h, id: old.id, type: old.type ?? 'application/octet-stream', size: old.data.byteLength, at: old.at ?? 0 })
      }
      c.continue()
    }
  },
}

function wait<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok()
    tx.onabort = () => no(tx.error ?? new Error('the write was stopped'))
    tx.onerror = () => no(tx.error)
  })
}

const isQuota = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { name?: string }).name === 'QuotaExceededError'

const range = (h: string): IDBKeyRange => IDBKeyRange.bound([h], [h, []])

export class Store {
  private blobBytes = 0
  private blobCount = 0
  private constructor(private readonly db: IDBDatabase, private readonly opts: StoreOptions) {}

  static async open(opts: StoreOptions = {}): Promise<Store> {
    const idb = opts.indexedDB ?? globalThis.indexedDB
    if (!idb) throw new Error('this browser has no IndexedDB (a private window in some browsers): nothing can be kept')
    const req = idb.open(opts.name ?? 'lastseen', SCHEMA_VERSION)
    req.onupgradeneeded = (ev) => {
      const db = req.result
      for (let v = ev.oldVersion + 1; v <= SCHEMA_VERSION; v++) STEPS[v]!(db, req.transaction!)
    }
    const db = await new Promise<IDBDatabase>((ok, no) => {
      req.onsuccess = () => ok(req.result)
      req.onerror = () => no(req.error)
      // Another tab holds an older version open. The person has to close it; say so instead of hanging.
      req.onblocked = () => no(new Error('another tab of this app is open with an older version: close it and reload'))
    })
    // A newer tab wants to upgrade: let it, this one stops writing.
    db.onversionchange = () => db.close()
    const s = new Store(db, opts)
    for (const b of await s.all<BlobInfo>('blobs')) { s.blobBytes += b.size; s.blobCount++ }
    return s
  }

  close(): void { this.db.close() }

  private async all<T>(store: string, h?: string): Promise<T[]> {
    const tx = this.db.transaction(store, 'readonly')
    return (await wait(tx.objectStore(store).getAll(h === undefined ? undefined : range(h)))) as T[]
  }

  // ---- houses
  houses(): Promise<HouseRow[]> { return this.all<HouseRow>('houses') }
  async putHouse(row: HouseRow): Promise<void> {
    const tx = this.db.transaction('houses', 'readwrite')
    tx.objectStore('houses').put(row)
    await done(tx)
  }

  /** Removes a house from this device for good: entries, pictures, scan, keys and settings. Other devices keep their copies. */
  async deleteHouse(h: string): Promise<void> {
    const gone = await this.all<BlobInfo>('blobs', h)
    const tx = this.db.transaction(['houses', 'entries', 'blobs', 'blobData', 'kv'], 'readwrite')
    tx.objectStore('houses').delete(h)
    for (const s of ['entries', 'blobs', 'blobData', 'kv']) tx.objectStore(s).delete(range(h))
    await done(tx)
    for (const b of gone) { this.blobBytes -= b.size; this.blobCount-- }
  }

  // ---- entries: append-only
  async entries<T extends Row>(h: string): Promise<T[]> {
    return (await this.all<{ h: string; id: string; row: T }>('entries', h)).map((r) => r.row)
  }

  /** Adds entries that are not there yet. An entry that is there is never written again, so nothing can be changed. Returns the new ones. */
  async addEntries<T extends Row>(h: string, rows: T[]): Promise<T[]> {
    if (rows.length === 0) return []
    const tx = this.db.transaction('entries', 'readwrite')
    const os = tx.objectStore('entries')
    const fresh: T[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      const had = await wait(os.getKey([h, row.id]))
      if (had === undefined) { os.add({ h, id: row.id, row }); fresh.push(row) }
    }
    try { await done(tx) } catch (e) {
      // Text is small. If even this does not fit, the caller frees pictures and tries again.
      if (isQuota(e)) throw new StoreFull(JSON.stringify(rows).length, 0)
      throw e
    }
    return fresh
  }

  // ---- pictures and scans: bytes named by their SHA-256
  static async blobId(bytes: Uint8Array): Promise<string> { return b64(await sha256(bytes)) }

  async putBlob(h: string, bytes: Uint8Array, type: string, at = Date.now()): Promise<string> {
    const id = await Store.blobId(bytes)
    if (await this.hasBlob(h, id)) return id
    const cap = this.opts.maxBlobBytes
    if (cap !== undefined && this.blobBytes + bytes.byteLength > cap) throw new StoreFull(bytes.byteLength, Math.max(0, cap - this.blobBytes))
    const tx = this.db.transaction(['blobs', 'blobData'], 'readwrite')
    tx.objectStore('blobs').put({ h, id, type, size: bytes.byteLength, at })
    tx.objectStore('blobData').put({ h, id, data: own(bytes).buffer })
    try { await done(tx) } catch (e) {
      if (isQuota(e)) throw new StoreFull(bytes.byteLength, 0)
      throw e
    }
    this.blobBytes += bytes.byteLength
    this.blobCount++
    return id
  }

  async hasBlob(h: string, id: string): Promise<boolean> {
    const tx = this.db.transaction('blobs', 'readonly')
    return (await wait(tx.objectStore('blobs').getKey([h, id]))) !== undefined
  }

  async getBlob(h: string, id: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string } | undefined> {
    const tx = this.db.transaction(['blobs', 'blobData'], 'readonly')
    const info = (await wait(tx.objectStore('blobs').get([h, id]))) as BlobInfo | undefined
    const data = (await wait(tx.objectStore('blobData').get([h, id]))) as { data: ArrayBuffer } | undefined
    if (!info || !data) return undefined
    return { bytes: new Uint8Array(data.data), type: info.type }
  }

  async blobs(h: string): Promise<BlobInfo[]> {
    return (await this.all<BlobInfo>('blobs', h)).map((b) => ({ id: b.id, type: b.type, size: b.size, at: b.at }))
  }

  async deleteBlob(h: string, id: string): Promise<void> {
    const tx = this.db.transaction(['blobs', 'blobData'], 'readwrite')
    const info = (await wait(tx.objectStore('blobs').get([h, id]))) as BlobInfo | undefined
    tx.objectStore('blobs').delete([h, id])
    tx.objectStore('blobData').delete([h, id])
    await done(tx)
    if (info) { this.blobBytes -= info.size; this.blobCount-- }
  }

  // ---- small settings per house (this device's keys, the circle's secret, open invitations)
  async get<T>(h: string, k: string): Promise<T | undefined> {
    const tx = this.db.transaction('kv', 'readonly')
    const r = (await wait(tx.objectStore('kv').get([h, k]))) as { v: T } | undefined
    return r?.v
  }
  async set(h: string, k: string, v: unknown): Promise<void> {
    const tx = this.db.transaction('kv', 'readwrite')
    if (v === undefined) tx.objectStore('kv').delete([h, k])
    else tx.objectStore('kv').put({ h, k, v })
    await done(tx)
  }

  // ---- room
  async usage(): Promise<Usage> {
    let used = 0, quota = 0, persisted = false
    const sm = (globalThis.navigator as Navigator | undefined)?.storage
    try {
      if (sm?.estimate) { const e = await sm.estimate(); used = e.usage ?? 0; quota = e.quota ?? 0 }
      if (sm?.persisted) persisted = await sm.persisted()
    } catch { /* a browser that refuses to say: report what we count ourselves */ }
    if (this.opts.maxBlobBytes !== undefined) quota = quota ? Math.min(quota, this.opts.maxBlobBytes) : this.opts.maxBlobBytes
    return { used: used || this.blobBytes, quota, pictures: this.blobCount, pictureBytes: this.blobBytes, persisted }
  }

  /** Asks the browser not to clear this site's data when the disk gets tight. Needs a tap from the person in some browsers. */
  async askToKeep(): Promise<boolean> {
    const sm = (globalThis.navigator as Navigator | undefined)?.storage
    try { return sm?.persist ? await sm.persist() : false } catch { return false }
  }
}

export const openStore = (opts?: StoreOptions): Promise<Store> => Store.open(opts)
