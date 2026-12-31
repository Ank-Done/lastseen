# src/store: the disk

Persistence only. No rule about who may see what lives here: that is `src/circle`, which is the only caller. Screens and agents never import this folder.

```ts
import { openStore } from '../store'
const store = await openStore()                 // IndexedDB database 'lastseen'; { name, indexedDB, maxBlobBytes } for tests
```

| Call | What it does |
| --- | --- |
| `houses()`, `putHouse(row)` | The list of houses on this device (`{ id, name, demo?, addedAt }`). |
| `entries(h)`, `addEntries(h, rows)` | The log of a house. **Append-only**: a row whose id is already there is never written again, so nothing can be changed or replaced. Returns the rows that were new. There is no call that changes or removes one entry. |
| `putBlob(h, bytes, type, at)`, `getBlob`, `hasBlob`, `blobs(h)`, `deleteBlob` | Pictures and scans. The id is the SHA-256 of the bytes (base64url), so the same picture is stored once and a received picture can be checked against the entry that names it. |
| `get(h, k)`, `set(h, k, v)` | Small settings of a house: this device's keys, the circle's secret, open invitations. |
| `deleteHouse(h)` | For good: entries, pictures, settings and keys of that house, in one transaction. |
| `usage()`, `askToKeep()` | `{ used, quota, pictures, pictureBytes, persisted }`; and the request to the browser not to clear the data. |

## Versions of the schema

`SCHEMA_VERSION` is 2. Each version has one step in `STEPS` (db.ts); opening an older database runs the missing steps in order inside the browser's upgrade transaction. A step only adds or moves, it never drops what a person stored. Version 2 moved the bytes of pictures out of the list of pictures (so that listing sizes does not load every picture); the test opens a version 1 database and reads its picture back.

If another tab holds an older version open, opening fails with a sentence that says so instead of hanging.

## When the disk is full

- A picture that does not fit throws `StoreFull` (`needed`, `free`) and nothing is half written. `maxBlobBytes` sets a limit by hand (tests, or a person's choice).
- Entries are text and small. They are written before anything else and are the last thing given up: `src/circle` writes a sighting without its picture when the picture does not fit, and frees pictures with `house.makeRoom(bytes)`: first those of withdrawn sightings, then those of sightings that a newer sighting of the same thing replaced, oldest first. Never the newest picture of a thing, a thing's own picture, a keyframe or the scan. A dropped picture can come back from another device of the circle.
- Browsers may clear a site's storage when the device runs short unless the site is "persisted". `askToKeep()` asks; the answer is the browser's.

## The encrypted file (pack.ts)

One file format for both ways out of the browser: the backup under a passphrase and the bundle for one member.

```
"LSEEN1\n" | u32 header length | header (JSON, readable) | chunks: u32 length, AES-256-GCM ciphertext (1 MiB of plain text each)
```

- The header says what the file is and how to get the key; it holds no secret. It is bound to every chunk (its hash is additional data), so a changed header fails like a changed byte.
- Each chunk has its own nonce (8 random bytes + counter) and a "last" flag, so chunks cannot be swapped, dropped or cut off at the end without `BadFile`.
- Backup: key = PBKDF2-SHA-256, 600 000 rounds, 16-byte salt; the passphrase needs at least 8 characters. A backup contains this device's private keys for the house: whoever has the file and the passphrase is that member.
- For a member: the key is random, sealed to that member's public key by `src/circle`, and the header is signed by the sender.
- Limits: the file is built and read in memory, so a house with gigabytes of scans needs that much memory to export. A short passphrase can be guessed offline by somebody who has the file; the rounds only slow that down.
