# src/circle: who may know what

Import from `src/circle` (index.ts). `src/store` is the disk underneath; the app and the agents need only this folder.

## The calls

```ts
import { openHome } from '../circle'

const home = await openHome()                       // IndexedDB 'lastseen'; openHome({ store, now }) in tests
const house = await home.createHouse({ name: 'Home', me: { name: 'Ana', colour: '#c2410c' }, demo?: true })
const house = await home.open(houseId)              // home.houses() lists { id, name, demo?, addedAt, me?: Member }
await home.deleteHouse(houseId)                     // for good: entries, pictures and keys of that house on this device
```

**Reading. Every read takes an asker and goes through the gate** (`asker` is a member id; default: this device's member). Reads are synchronous.

```ts
house.whereIs(text, asker?): Told                   // Told = Answer & { notes: Note[]; who?: Member; camera?; rivals?: Seen[]; withheld? }
house.whereIsThing(thingId, asker?): Told
house.trail(thingId, asker?): TrailStep[]           // newest first: { kind: 'sighting', seen: Seen, ageMs } | { kind: 'withheld', withheld, ageMs }
house.whoHadItLast(thingId, asker?): LastHad        // 'known' { holder, basis: 'took'|'left', step, ageMs, since, disclaimer } | 'only-reported' { reporter?, camera?, step } | 'unknown' { reason }
house.view(asker?): View                            // { me?, house: House, things, sightings: Seen[], withheld, members, cameras, someRoomsClosed, now }, already cut down
house.picture(id, asker?): Promise<Blob | undefined>   // Sighting.picture, Thing.picture, Keyframe.picture, scan blobs are picture ids
house.whoSees({ roomId } | { thingId }, asker?): Member[]   // THE answer to "who can see this?": the gate's own rule, guests included
house.whoCanSee(roomId, asker?): Member[]           // the same for a room (older name)
```

`whoSees({ roomId })`: everybody who may know what happens in that room now. `whoSees({ thingId })`: everybody who is told where that thing is now (they may have its newest report; before any report, everybody who knows the thing). Empty when the asker may not know the room or the thing. Screens and agents should use this and no rule of their own: a guest needs the room on their list **and**, where a room is kept for named people, their name there too.

`Seen` = `{ sighting, entryId, order, when, by?: Member, camera?, room?, retracted?, clockDoubt }`. **`entryId` is the key of a sighting.** `sighting.id` is chosen by its reporter and is unique per reporter only: two people may hold the same id (one of them on purpose), and both sightings are shown. `notes` says what an honest sentence needs: `old`, `conflict`, `clock-doubt`, `by-hand`, `seen-since-without-place`, `place-withheld`, `demo`.

`whereIs` understands names and other names, Spanish and English, plurals, typos, "my / mis" and "Beto's / de Ana". Several things that fit give `ask-which`; nothing that fits gives `no-such-thing`. It never guesses.

**Writing. Everything is signed by this device's member; a correction is a new entry.**

```ts
await house.putThing({ name, otherNames?, ownerId?, labelSize?, colour?, picture?: Blob | Uint8Array | string, id? }): Promise<Thing>
await house.retireThing(thingId)
await house.report({ thingId, what: 'seen'|'took'|'left', place?, picture?, note?, at?, camera? }): Promise<Sighting>   // at: when it was seen, if earlier than now
await house.correct(sightingId | entryId, replacement?, why?) // the old one stays, marked withdrawn; own sightings, or any as owner
await house.putRoom(room) / removeRoom(id) / putAnchor(anchor) / removeAnchor(id)       // rooms and cameras: owner only
await house.putKeyframe({ ...keyframe, picture }) / removeKeyframe(id) / house.setScan({ mesh?, cloud? })
await house.putCamera({ id?, name, roomId? }) / removeCamera(id)                        // listed to everybody in the circle, guests too
```

**The circle.**

```ts
const { link, code, expires } = await house.invite({ rights, until?, rooms?, things?, validMs? })   // link = page + '#join=' + code; code is the QR text
const session = house.connect(transport, { confirmJoin: async ({ name, code, rights }) => boolean })   // without confirmJoin nobody can join through it
const house = await home.join(linkOrCode, { name, colour }, transport, { onCode })                    // resolves after the owner's yes; house.joinCode
await house.setMember(memberId, { rights?, until?, rooms?, things?, name?, colour? })                 // owner
await house.setGuestRooms(guestId, roomIds)        // owner: THE call that changes a guest's rooms; the whole list at once, [] closes all
await house.revoke(memberId) / house.leave() / house.newSecret()
const blob = await house.exportFor(memberId); await house.importFrom(blob)   // the encrypted file: the way that always works
const blob = await home.backup(houseId, passphrase); const house = await home.restore(blob, passphrase)
house.on('change' | 'peers' | 'full' | 'revoked', cb)       session.peers(): Member[]       session.stop()
```

Transports: `memoryNet()` (simulated devices, tests), `broadcastTransport()` (tabs of one browser), `trysteroTransport(joinRoom, { config?, onTrouble? })` (browser to browser; see "Sync").

**For the agents:** `toolsFor(house, screenTools?, { picturesToModel })` gives the `HouseTools` of `src/agent/house-tools.ts` for this device's member. No method takes an id of who is asking.

**Disk.** `await home.usage()`, `await home.askToKeep()`, `await house.makeRoom(bytes)`. A picture that does not fit throws `StoreFull` and the event `full` fires; text entries are kept first (see `src/store/README.md`).

## How it is built

- **A signed log that only grows.** Everything shared is an entry `{ id, h, a, at, seen, b, sig }`: `id` is the SHA-256 of the content, `sig` the author's signature (Ed25519, or ECDSA P-256 where a browser lacks it; keys are made in the browser with WebCrypto and the private halves stay in IndexedDB). Two devices merge by taking the union of their entries. The same entry twice is one entry, so merging cannot lose or duplicate anything, in any order.
- **State is replayed** from the log by a pure function (`state.ts`), the same on every device. It also decides who was allowed to say what: only an owner admits, changes or removes members and draws rooms; members register things; anybody in the circle reports sightings, in their own name only (a camera's sightings are signed by the member whose device runs it).
- **A guest reports only what was opened to them,** judged by the guest's card at that point of the log: a thing given to them, anywhere; any thing at a point inside a room on their list (a room the place names must be on the list too, and a name alone is not enough); and without a place ("I took it") a thing that an earlier report had shown them. Everything else a guest signs is refused by every device, whoever passes it on. When an owner takes rooms or things away from a guest, the change lists the guest's earlier reports the owner had; another report for what was closed, turning up later with a date from when it was open, is refused too.
- **Whose record is it.** A sighting's id counts per reporter, so nobody can take another person's id and push their report out with an earlier date (the review of 30 Dec 2026 showed a guest doing that). The same reporter using an id again says it again: the later one stands. Things, marks, keyframes, rooms and cameras are shared by id among those who may write them (owner, or owner and members): the last change in the order of the log counts, which an earlier date cannot win; a guest can write none of them. Member cards are written by owners only and keep their keys. A withdrawal names an entry by its hash and works only for the reporter or an owner. A picture's name is the hash of its bytes.
- **Order when clocks differ.** `order = max(author's clock, the latest thing the author had seen + 1)`. It is the same on every device and an answer can never sort before its question, whatever a clock says. People are never shown that number: they are shown `when`, the author's time bounded by what this device knows (never later than the moment the entry arrived here). When an author's clock disagrees with the log by more than two minutes the sighting carries `clockDoubt`, and such a place is never called `measured`.
- **Answering** (`answer.ts`, `names.ts`) is pure and works on a `View` that the gate already cut down, so it cannot leak. Rules: the newest report wins; reports within two minutes of each other, by people who had not seen each other's report, that name places further apart than their doubts are a conflict (the better kind of measurement is shown, as `estimated`, with the other in `rivals`); somebody who had seen the other report and names another place is saying that the thing moved; "took" puts the thing with a person, not at a place; a place typed by hand, a doubt above 0.35 m, a clock in doubt or an age above three days is `estimated`; withdrawn reports do not count; `whoHadItLast` tells "said they took or put it" from "only saw it" and always carries the sentence that this is a record, not proof.

## The gate

One function decides every read (`sees(state, entry, member, now)` in `gate.ts`). A member's view is rebuilt from exactly the entries that member may have, so asking Ana's phone "as Beto" gives what Beto's own phone says (tested). The same function decides what a device **sends**: an entry a member may not see is never sent to that member's device. That, and not a hidden field, is the privacy.

- owner and member: every room whose `onlyFor` is absent or names them. An owner is not above a private room: `onlyFor` binds them too.
- guest: only the rooms and things in their grant. A thing is known to a guest when it was granted or was seen in a room they may see. A room counts for a guest when it is on their list and, if the room is kept for named people (`onlyFor`), they are named there too; `setGuestRooms` writes both.
- access with `until` in the past: nothing, on every device, and nothing more is sent.
- a sighting keeps the audience of the room as it was when the sighting was made: adding somebody to a private room later does not open its old sightings; closing a room later does not take back what was already told.
- whoever wrote an entry always sees it. Every camera is listed to everybody. `whoCanSee(room)` is open to all who may see the room.
- the scan (mesh, point cloud) shows every room, so it goes only to those who may see every room.
- a sighting with no place in any room ("I took it", or a house without a plan) is known to members; to a guest only for a granted thing. A guest's own "I took it" for a thing that was not given to them is told only to those who may know one of the reports that had shown the guest the thing (the owner of the thing still gets who and when, see below).

### What leaks (thought through, and written down)

1. **Non-interference is the goal:** whoever may not see a room gets the answer they would get if nothing had ever happened there: the older visible place with its true age, or `never-seen`. There is no "hidden" marker, no count, no gap in a numbering.
2. **One deliberate exception: the owner of a thing.** If your thing was last reported where you may not look, you are told **who** reported it, **when** and whether they took or left it, never where (`unknown / not-allowed`, note `place-withheld`). Reason: the app exists so that a person learns who had their things; a private room must not become the place where somebody else's things disappear. Cost: the owner learns that the reporter was in some room closed to them at that time. With one private room that names the room. A sighting's author signs this short version separately so it can be passed on without the place.
3. **The list of members** (names, rights, end dates, a guest's granted room ids) is known to every member and guest: devices need it to check signatures.
4. **Things:** members see the list of registered things, also those never seen in a room open to them. Guests do not.
5. **A room that closes** is known as closed to those who knew it (`someRoomsClosed`); a room somebody never knew stays unknown to them.
6. **Silence can speak.** A thing that everybody used to report and that is suddenly never reported again may make a person guess. No design that keeps a log readable by its circle avoids this.
7. **Reporter's own entries:** a guest who reports a thing in a room and later loses that room still sees their own report.
8. **Ids** of entries are hashes of content; a hidden entry's id is never sent, so nothing can be tested against it.
9. **A device judges a place only against the rooms it knows.** A member who reports a thing at a point inside a room that is closed to them (their device has never heard of that room) writes, as far as their device can tell, a sighting in no room, and such a sighting is known to members. Devices that know the room hide it; the reporter's device, and whoever gets it from there, do not. The reporter was standing in that room, so they are passing on what they saw themselves; still, it is a place in a private room that people outside it can learn. Not solved.
10. **A notice to the owner of a thing** (who, when; not where) hides the place, so nobody can check it against the rooms. From a guest's device it counts only for a thing given to that guest; a member can send a false one ("somebody reported your keys where you may not look"). It names its signer, a date in the future is cut down to now, and the next report the owner can see takes its place.

## Sync

No server of ours. `house.connect(transport)` joins a meeting place whose name and password are derived from the circle's secret, and for each device found there (`sync.ts`):

1. `hi` in clear: member id, a one-time P-256 key, a nonce.
2. `auth`, sealed: a signature with the member's long-term key over both one-time keys and the other side's nonce. From here on everything is AES-256-GCM under keys only those two devices have, whatever the transport does (forward secret: the one-time keys are dropped with the page).
3. `admin`: the entries about the circle, only to a proven member.
4. `have` / `want` / `entries`: lists of entry ids the other side may see, then the missing entries. Each entry is checked on arrival (id, signature, author in the circle, rights at that moment) whoever delivered it, so entries can travel through a third member.
5. Pictures by their hash, on request, in chunks, only when the asker may see an entry that names the picture; the hash is checked on arrival.

New entries are pushed to connected devices at once, and with them the names of older entries they opened: the first sighting of a thing in a room a guest may see makes the thing itself known to that guest; a room or a thing opened later brings what belongs to it (tested without a new connection, also through a third device). Closing works the other way only from then on: nothing new is sent and the app stops showing it, but what was sent stays on that device. Going offline needs nothing special: a device writes locally and the next meeting exchanges the difference (tested with two and three devices, clocks an hour slow and two days fast, and devices that were away).

**Joining.** The link holds a one-time secret after the `#` (browsers do not send that part to a server). The joiner's device makes its keys, sends a request sealed with that secret, and the owner's device shows the name and six digits; the joiner sees the same six digits and should say them aloud. Only then the owner's device writes the member entry, with the rights stored with the invitation (the request cannot ask for more), and answers with the circle's secret sealed for the new member's own key, so that somebody else who saw the link cannot read it. An invitation works once and ends (default one day).

**Taking access away.** `revoke` writes a signed removal that lists the removed member's entries the owner accepts; anything else signed by that member is refused by every device, also when passed on by somebody else and also with an old date (tested). Then the owner writes a new secret sealed for each remaining member, and the circle moves to a new meeting place. **What the removed device already received stays on it and cannot be called back.** The app on it stops showing it; a changed app would not. The same holds for an ended guest and for every sighting ever sent to anybody. Devices also go to the two previous meeting places for 14 days (`OLD_PLACE_MS`), for members who were away during the change (tested). **A removed member still knows those places.** What they can learn there: that some device of the house is online and, on a real network, its network address. Not whose device it is: at a place the circle has left, a device does not say who it is, waits for the other end to prove that it is a current member, and only then hands over the signed entries that say where the circle went (tested with a device that keeps knocking after its removal). A member who was away gives their own name there, because their device does not know yet that the place was left. After 14 days nobody goes there; somebody who was away longer comes back with the file. A guest whose time simply ran out was not removed: they still know the current place and see who is online there, until an owner calls `revoke` or `newSecret`.

**The file.** `exportFor(member)` writes one encrypted file with everything that member may see; only their device can open it and it is signed by the sender. Send it any way at all (cable, memory stick, mail). `importFrom` merges. This works on any network, and it is the fallback for everything below.

### Trystero, and what else we looked at

`trysteroTransport(joinRoom, { config?, onTrouble? })` adapts [Trystero](https://github.com/dmotz/trystero) 0.27.0 (MIT, pinned exactly, with its `@trystero-p2p` packages). The library is passed in (`import { joinRoom } from 'trystero'`), so pages that do not share never load it. By default it finds peers through public Nostr relays; other meeting places (MQTT, BitTorrent trackers, Supabase, Firebase, a relay of one's own) are separate packages. We join with `identity: 'none'`, so Trystero keeps no user id of its own in the browser; members prove themselves with the circle's keys.

**Run in real browsers** (`node src/circle/live/run-live.mjs`, three headless Edge profiles of their own on one computer, public relays, invented data): invitation with the six digits, sightings both ways, a 300 000-byte picture, a private room that does not arrive, a browser closed and opened again, three devices, removal of a member with the move to a new meeting place, two tabs over BroadcastChannel, the file, and a P-256 member among Ed25519 members: 17 of 17 checks. Freshly loaded pages found each other in 10 of 10 tries (median 1.3 s, slowest 9.2 s). **Leaving a room and joining the same room again in the same page is not reliable** (6 of 10 within 60 s, often 20 s): connect once when the house opens and keep the session; to start over, reload the page. Not measured: two different networks. All three profiles sat on one computer, so nothing here says how often a home router or a phone network blocks the direct connection.

- **What the public relays learn:** the IP addresses of the devices, when they are online, and a hashed room name (Trystero hashes the topic; ours is already an HMAC of the circle's secret, so it says nothing and changes when a member is removed). The connection offers are encrypted with the room password. They do not see entries, names or pictures: those flow device to device over WebRTC (DTLS), and inside that our own encryption for the one member at the other end.
- **STUN servers** (by default public ones run by large companies) learn the IP addresses too. Other servers can be set in `config.rtcConfig`.
- **Strict networks:** behind symmetric NAT, carrier-grade NAT, many company and campus firewalls, and some VPNs, a direct connection fails; expect roughly one pair in ten. `onTrouble` then reports `peer-connect-failed` and the screen should offer the file. The fix is a TURN relay (`config.turnConfig`), which is a server somebody has to run or rent; it carries only ciphertext. We ship none: "no server of ours" means those pairs use the file. If relays are blocked altogether, nothing is found and the file remains.
- **Alternatives:** PeerJS and simple-peer need a signalling server of one's own or somebody else's; y-webrtc brings a CRDT we do not need (our log already merges by union); libp2p in the browser is heavy and still needs relays; a Nostr "mailbox" (encrypted entries stored on relays for a device that is offline) would let two phones sync without being online together and passes strict networks over port 443, but relays would then hold our ciphertext for a while and limit its size. That last one is the most useful next step and is not built.

## Threat model

Who we think about, what we do, and what we do not solve.

| Who | What we do | What we do not solve |
| --- | --- | --- |
| **The jealous partner** (a member, or an owner, who wants to know where a person is) | There is no entry for a person's place: the set of entry kinds is fixed and an unknown kind is refused on arrival (tested). A guide's own position lives only in the page's memory and is never written or sent. A sighting says where a **thing** was and who reported it. Cameras are listed to everybody, guests too, and `whoCanSee(room)` shows every watcher. Private rooms bind the owner too. | A sighting still says that its reporter stood near that thing at that time; many sightings by one person are a trace of that person. A camera in a shared room records things, and with them the people who move them. An owner can put a camera in a room and everybody will see it listed, but a listing is not consent. Whoever controls another person's unlocked phone reads what that person may read. The app should say this in plain words where sightings are made. |
| **The burglar who gets the scan** | The scan goes only to members who may see every room, never to guests, and only over connections encrypted to that member's device; the file and the backup are encrypted; `deleteHouse` removes it from a device. | It is stored unencrypted inside the browser's storage of each such member's device: whoever unlocks that phone or copies its profile has the floor plan, the pictures and the list of valuables with their places. Do not scan what you would not show a house guest; private rooms can simply stay unscanned. |
| **The guest who stays too long** | Access carries an end date that every device applies by its own clock: after it nothing is shown and nothing more is sent. A guest sees only granted rooms and things, and can report only there: a report for another room or thing is refused by every device, also with an old date. The owner can remove a guest at once; the circle then moves to a new secret, and at the places it left no device says who it is. | What the guest's device received before stays on it (see above). Until an owner calls `revoke` or `newSecret`, an ended guest still knows the meeting place and can see **which members' devices** are online and their network addresses, not what they say. A removed guest can see for 14 days that some device is online at the old places, and its address. A guest whose clock is set back keeps seeing the old copy on their own device. A guest can still lie inside what was opened to them ("the laptop is in the kitchen"). |
| **The relay** (and anybody on the network path) | It sees ciphertext, a random-looking topic that changes when a member is removed, IP addresses and timing. It cannot read, forge or change entries: every entry is signed and every message authenticated. It cannot join: joining needs the invitation's secret and the owner's yes. | It can see how many devices meet and when, link that to IP addresses, drop or delay messages, and replay old ones (harmless: entries are idempotent, but we keep no counters). It cannot be stopped from refusing service; the file is the answer. |
| **A stolen phone** | The owner removes that member: from then on its signature is refused everywhere and it no longer finds the circle. Its backups are useless without the passphrase. | Everything the phone had is readable to whoever unlocks it: the house's data is not encrypted at rest with a passphrase of its own (the phone's own lock is the protection). If the stolen phone is the only owner's, nobody can remove it: keep a backup, or have two owners. Until the removal reaches the other devices, the thief's reports are accepted. |
| **A member who lies** | Every sighting is signed and cannot be denied, changed or backdated before things its author had already seen; a withdrawal is itself an entry and the withdrawn report stays visible in the trail; nobody can report in another's name; conflicts between reports are shown, not hidden; a place typed by hand is never called measured; "who had it last" says in every answer that it is a record of what was logged, not proof. | A signed lie is still a lie: somebody can report a thing where it is not, or take it and report nothing. A member can change a thing that somebody else registered, also whose it is (the last change counts), and then gets the who-and-when notices meant for its owner. A member can set their clock wrong (the order holds; the time shown is marked as in doubt only when it disagrees with the log). An owner can lie too, and an owner can remove others. A member can keep entries from somebody they talk to, which looks like being offline. The app can show the record; it cannot be the judge. |

Smaller points, said once: one device is one member (a restored backup makes a second device with the same keys, which works but both write as the same person); identities are bound to names only by the owner's word and the six digits; the comparison of entry ids on each meeting, and the replay of the log after every change, grow with the log and want a smarter scheme beyond some tens of thousands of entries; an entry is limited to 64 KB.
