// How bytes get from one device to another. The circle trusts none of these: everything it sends is already
// encrypted for one member and signed (sync.ts). A transport only has to find the other devices and carry bytes.

export interface Channel {
  /** Called when a device appears on or leaves the topic. */
  onPeer(cb: (peer: string, here: boolean) => void): void
  onMessage(cb: (peer: string, data: Uint8Array) => void): void
  send(peer: string, data: Uint8Array): void
  leave(): void
  /** Tests only: lets a simulated network know that work is still going on. */
  busy?(work: Promise<unknown>): void
}
export interface Transport {
  /** `topic` and `password` are made from the circle's secret; without it nobody finds or reads the meeting place. */
  join(topic: string, password: string): Channel
}

// ---- simulated devices, for tests: go offline, cut a line, count what crossed

export interface MemoryNet {
  device(name: string): Transport
  setOnline(name: string, online: boolean): void
  /** Resolves when nothing is in flight and nobody is working any more. */
  quiet(): Promise<void>
  /** Every message that crossed, as the network (a relay, an eavesdropper) saw it. */
  log: { from: string; to: string; topic: string; data: Uint8Array }[]
}

export function memoryNet(): MemoryNet {
  interface End { name: string; topic: string; peer: ((p: string, here: boolean) => void)[]; msg: ((p: string, d: Uint8Array) => void)[] }
  const ends = new Set<End>()
  const offline = new Set<string>()
  const log: MemoryNet['log'] = []
  let working = 0
  const track = (p: Promise<unknown>): void => { working++; void p.catch(() => undefined).finally(() => { working-- }) }
  const later = (fn: () => void): void => track(new Promise<void>((ok) => setTimeout(() => { try { fn() } finally { ok() } }, 0)))
  const others = (e: End): End[] => [...ends].filter((o) => o !== e && o.topic === e.topic && o.name !== e.name && !offline.has(o.name))
  const meet = (e: End): void => {
    if (offline.has(e.name)) return
    for (const o of others(e)) later(() => { for (const cb of e.peer) cb(o.name, true); for (const cb of o.peer) cb(e.name, true) })
  }
  const part = (e: End): void => { for (const o of others(e)) later(() => { for (const cb of o.peer) cb(e.name, false); for (const cb of e.peer) cb(o.name, false) }) }
  return {
    log,
    device: (name) => ({
      join(topic) {
        const e: End = { name, topic, peer: [], msg: [] }
        ends.add(e)
        later(() => meet(e))
        return {
          onPeer: (cb) => { e.peer.push(cb) },
          onMessage: (cb) => { e.msg.push(cb) },
          send(peer, data) {
            if (offline.has(name) || !ends.has(e)) return
            const copy = data.slice()
            later(() => {
              if (offline.has(name) || offline.has(peer)) return
              for (const o of ends) if (o.name === peer && o.topic === topic) { log.push({ from: name, to: peer, topic, data: copy }); for (const cb of o.msg) cb(name, copy) }
            })
          },
          leave() { if (ends.has(e)) { part(e); ends.delete(e) } },
          busy: track,
        }
      },
    }),
    setOnline(name, online) {
      const mine = [...ends].filter((e) => e.name === name)
      if (online) { offline.delete(name); mine.forEach(meet) } else { mine.forEach(part); offline.add(name) }
    },
    async quiet() {
      let calm = 0
      while (calm < 3) {
        await new Promise((ok) => setTimeout(ok, 1))
        calm = working === 0 ? calm + 1 : 0
      }
    },
  }
}

// ---- tabs and windows of one browser (and a quick way to try two "devices" on one computer)

export function broadcastTransport(self: string = crypto.randomUUID()): Transport {
  return {
    join(topic) {
      const bc = new BroadcastChannel('lastseen:' + topic)
      const peerCbs: ((p: string, here: boolean) => void)[] = []
      const msgCbs: ((p: string, d: Uint8Array) => void)[] = []
      const known = new Set<string>()
      bc.onmessage = (ev: MessageEvent) => {
        const m = ev.data as { from: string; to?: string; kind: 'here' | 'hello' | 'bye' | 'data'; data?: Uint8Array }
        if (!m || m.from === self || (m.to && m.to !== self)) return
        if (m.kind === 'bye') { if (known.delete(m.from)) for (const cb of peerCbs) cb(m.from, false); return }
        if (!known.has(m.from)) {
          known.add(m.from)
          if (m.kind === 'here') bc.postMessage({ from: self, to: m.from, kind: 'hello' })
          for (const cb of peerCbs) cb(m.from, true)
        }
        if (m.kind === 'data' && m.data) for (const cb of msgCbs) cb(m.from, new Uint8Array(m.data))
      }
      bc.postMessage({ from: self, kind: 'here' })
      return {
        onPeer: (cb) => { peerCbs.push(cb) },
        onMessage: (cb) => { msgCbs.push(cb) },
        send: (peer, data) => bc.postMessage({ from: self, to: peer, kind: 'data', data }),
        leave: () => { bc.postMessage({ from: self, kind: 'bye' }); bc.close() },
      }
    },
  }
}

// ---- browser to browser over WebRTC, found through public relays: Trystero 0.27.0 (MIT)
//
// The library is handed in, so pages that do not sync do not load it:
//   import { joinRoom } from 'trystero'
//   house.connect(trysteroTransport(joinRoom), { confirmJoin })
// The shapes below are the part of the installed types (node_modules/@trystero-p2p/core/dist/types.d.mts) that is
// used here. Checked in real browsers by src/circle/live/run-live.mjs; see README, "Sync".

/** What went wrong in the room, in Trystero's words. `peer-connect-failed`: the two networks do not let the devices
 *  reach each other directly (the file is the way then). `relay-failed`: the meeting place itself is out of reach. */
export interface LinkTrouble { code: string; message: string; peerId?: string; turnConfigured?: boolean }
export interface TrysteroRoomLike {
  makeAction(namespace: string): {
    send(data: Uint8Array<ArrayBuffer>, options?: { target?: string | string[] | null }): Promise<void>
    onMessage(handler: (data: unknown, context: { peerId: string; userId: string }) => unknown): unknown
  }
  onPeerJoin(handler: (context: { peerId: string; userId: string }) => unknown): unknown
  onPeerLeave(handler: (context: { peerId: string; userId: string }) => unknown): unknown
  onError(handler: (error: LinkTrouble) => unknown): unknown
  leave(): Promise<void>
}
export type TrysteroJoin = (config: { appId: string; password?: string; identity?: 'none' | 'local'; [k: string]: unknown }, roomId: string) => TrysteroRoomLike
export interface TrysteroOptions {
  /** Passed on to Trystero's joinRoom: `relayConfig`, `rtcConfig`, `turnConfig`. */
  config?: Record<string, unknown>
  /** Called when a connection could not be made, so that the screen can offer the file. */
  onTrouble?: (trouble: LinkTrouble) => void
}

export function trysteroTransport(joinRoom: TrysteroJoin, opts: TrysteroOptions = {}): Transport {
  return {
    join(topic, password) {
      // identity 'none': Trystero would otherwise keep a user id of its own in this browser that looks the same in every
      // room. Members prove who they are with the circle's keys (sync.ts), not with Trystero's.
      const room = joinRoom({ appId: 'lastseen.app/circle', ...opts.config, identity: 'none', password }, topic)
      const action = room.makeAction('ls')
      room.onError((e) => { try { opts.onTrouble?.({ code: e.code, message: e.message, ...(e.peerId ? { peerId: e.peerId } : {}), ...(e.turnConfigured !== undefined ? { turnConfigured: e.turnConfigured } : {}) }) } catch { /* the screen's problem */ } })
      return {
        onPeer(cb) {
          room.onPeerJoin((c) => cb(c.peerId, true))
          room.onPeerLeave((c) => cb(c.peerId, false))
        },
        onMessage(cb) {
          action.onMessage((data, c) => {
            if (data instanceof Uint8Array) cb(c.peerId, data)
            else if (data instanceof ArrayBuffer) cb(c.peerId, new Uint8Array(data))
            else if (ArrayBuffer.isView(data)) cb(c.peerId, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
          })
        },
        send(peer, data) {
          const own = new Uint8Array(data.byteLength)
          own.set(data)
          action.send(own, { target: peer }).catch(() => undefined)
        },
        leave() { room.leave().catch(() => undefined) },
      }
    },
  }
}
