import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { BadFile, SCHEMA_VERSION, StoreFull, canon, openBundle, openStore, openWithPassphrase, random, readHeader, sealBundle, sealWithPassphrase, sha256, b64, utf8 } from './index'
import type { Bundle } from './index'

const fresh = (opts: object = {}) => openStore({ name: 'ls-' + Math.random(), indexedDB: new IDBFactory(), ...opts })

describe('store: entries are only ever added', () => {
  it('keeps the first copy of an entry and says which were new', async () => {
    const s = await fresh()
    await s.putHouse({ id: 'h1', name: 'Home', addedAt: 1 })
    expect((await s.addEntries('h1', [{ id: 'a', n: 1 }, { id: 'b', n: 2 }])).map((r) => r.id)).toEqual(['a', 'b'])
    expect((await s.addEntries('h1', [{ id: 'a', n: 99 }, { id: 'c', n: 3 }])).map((r) => r.id)).toEqual(['c'])
    const all = await s.entries<{ id: string; n: number }>('h1')
    expect(all.map((r) => [r.id, r.n]).sort()).toEqual([['a', 1], ['b', 2], ['c', 3]])
  })

  it('keeps houses apart and deletes one for good', async () => {
    const s = await fresh()
    for (const h of ['h1', 'h2']) {
      await s.putHouse({ id: h, name: h, addedAt: 1 })
      await s.addEntries(h, [{ id: 'x', from: h }])
      await s.putBlob(h, utf8('picture of ' + h), 'image/jpeg', 5)
      await s.set(h, 'identity', { secret: h })
    }
    await s.deleteHouse('h1')
    expect((await s.houses()).map((h) => h.id)).toEqual(['h2'])
    expect(await s.entries('h1')).toEqual([])
    expect(await s.blobs('h1')).toEqual([])
    expect(await s.get('h1', 'identity')).toBeUndefined()
    expect(await s.entries('h2')).toHaveLength(1)
    expect(await s.blobs('h2')).toHaveLength(1)
    expect(await s.get('h2', 'identity')).toEqual({ secret: 'h2' })
  })
})

describe('store: pictures', () => {
  it('names a picture by its content, stores it once, gives it back', async () => {
    const s = await fresh()
    const bytes = random(5000)
    const id = await s.putBlob('h', bytes, 'image/jpeg', 7)
    expect(id).toBe(b64(await sha256(bytes)))
    expect(await s.putBlob('h', bytes, 'image/jpeg', 8)).toBe(id)
    expect(await s.blobs('h')).toEqual([{ id, type: 'image/jpeg', size: 5000, at: 7 }])
    const back = await s.getBlob('h', id)
    expect(back?.type).toBe('image/jpeg')
    expect(Array.from(back!.bytes)).toEqual(Array.from(bytes))
    expect(await s.hasBlob('h', id)).toBe(true)
    await s.deleteBlob('h', id)
    expect(await s.hasBlob('h', id)).toBe(false)
    expect(await s.getBlob('h', id)).toBeUndefined()
  })

  it('says StoreFull when there is no room, and still takes entries', async () => {
    const s = await fresh({ maxBlobBytes: 1000 })
    await s.putBlob('h', random(600), 'image/jpeg')
    await expect(s.putBlob('h', random(600), 'image/jpeg')).rejects.toBeInstanceOf(StoreFull)
    expect(await s.blobs('h')).toHaveLength(1)
    expect(await s.addEntries('h', [{ id: 'still-fine' }])).toHaveLength(1)
    const u = await s.usage()
    expect(u.pictures).toBe(1)
    expect(u.pictureBytes).toBe(600)
  })
})

describe('store: versions of the schema', () => {
  it('moves a version 1 database to the current one without losing a picture', async () => {
    const idb = new IDBFactory()
    const bytes = random(300)
    const id = b64(await sha256(bytes))
    await new Promise<void>((ok, bad) => {
      const req = idb.open('old', 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore('houses', { keyPath: 'id' })
        db.createObjectStore('entries', { keyPath: ['h', 'id'] })
        db.createObjectStore('blobs', { keyPath: ['h', 'id'] })
        db.createObjectStore('kv', { keyPath: ['h', 'k'] })
      }
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction(['houses', 'entries', 'blobs'], 'readwrite')
        tx.objectStore('houses').put({ id: 'h', name: 'Old', addedAt: 1 })
        tx.objectStore('entries').put({ h: 'h', id: 'e1', row: { id: 'e1', n: 1 } })
        tx.objectStore('blobs').put({ h: 'h', id, type: 'image/png', at: 3, data: bytes.buffer })
        tx.oncomplete = () => { db.close(); ok() }
        tx.onerror = () => bad(tx.error)
      }
      req.onerror = () => bad(req.error)
    })
    expect(SCHEMA_VERSION).toBeGreaterThan(1)
    const s = await openStore({ name: 'old', indexedDB: idb })
    expect((await s.houses())[0]?.name).toBe('Old')
    expect(await s.blobs('h')).toEqual([{ id, type: 'image/png', size: 300, at: 3 }])
    expect(Array.from((await s.getBlob('h', id))!.bytes)).toEqual(Array.from(bytes))
  })
})

describe('the encrypted file', () => {
  const bundle = (): Bundle => ({
    house: { id: 'h', name: 'Home', addedAt: 1 }, entries: [{ id: 'a', text: 'las llaves están en la cocina' }, { id: 'b' }],
    kv: { identity: { k: 'private' } }, blobs: [{ info: { id: 'p1', type: 'image/jpeg', size: 2_500_000, at: 1 }, bytes: random(65536).slice(0, 0) }],
  })

  it('goes round with a passphrase, large pictures included', async () => {
    const b = bundle()
    const big = new Uint8Array(2_500_000)
    for (let i = 0; i < big.length; i += 65536) big.set(random(Math.min(65536, big.length - i)), i)
    b.blobs[0]!.bytes = big
    const file = await sealWithPassphrase(b, 'correct horse battery', 1000)
    const back = await openWithPassphrase(file, 'correct horse battery')
    expect(canon(back.entries)).toBe(canon(b.entries))
    expect(back.kv).toEqual(b.kv)
    expect(back.blobs[0]!.bytes.length).toBe(big.length)
    expect(b64(await sha256(back.blobs[0]!.bytes))).toBe(b64(await sha256(big)))
    // Nothing readable in the file but the header.
    const asText = new TextDecoder('latin1').decode(file)
    expect(asText).not.toContain('llaves')
    expect(asText).not.toContain('private')
    expect(readHeader(file).header.kind).toBe('backup')
  })

  it('refuses a short passphrase, a wrong one, a changed byte, a changed header and a cut file', async () => {
    const b = bundle()
    b.blobs = []
    await expect(sealWithPassphrase(b, 'short', 1000)).rejects.toThrow()
    const file = await sealWithPassphrase(b, 'correct horse battery', 1000)
    await expect(openWithPassphrase(file, 'wrong horse battery')).rejects.toBeInstanceOf(BadFile)
    const flipped = file.slice()
    flipped[flipped.length - 20]! ^= 1
    await expect(openWithPassphrase(flipped, 'correct horse battery')).rejects.toBeInstanceOf(BadFile)
    await expect(openWithPassphrase(file.slice(0, file.length - 30), 'correct horse battery')).rejects.toBeInstanceOf(BadFile)
    await expect(openWithPassphrase(utf8('not a file of ours at all'), 'correct horse battery')).rejects.toBeInstanceOf(BadFile)
    const key = random(32)
    const sealed = await sealBundle(b, key, { kind: 'for-member', to: 'ana' })
    const s = new TextDecoder('latin1').decode(sealed)
    const at = s.indexOf('"ana"')
    const forged = sealed.slice()
    forged[at + 1] = 'e'.charCodeAt(0)
    await expect(openBundle(forged, key)).rejects.toBeInstanceOf(BadFile)
    expect((await openBundle(sealed, key)).entries).toHaveLength(2)
  })
})
