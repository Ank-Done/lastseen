// The circle between real browsers: three headless Edge profiles of their own (three "phones"), the real
// IndexedDB, WebCrypto, BroadcastChannel, and WebRTC through Trystero's public relays.
//
//   node src/circle/live/run-live.mjs                 the whole walk, once
//   node src/circle/live/run-live.mjs --tries 10      only: how often do two profiles find each other? (60 s each).
//                                                     Each try loads both pages anew, as a person opening the app does.
//   node src/circle/live/run-live.mjs --tries 10 --same-page   the same without reloading: leave the room, join it again
//   node src/circle/live/run-live.mjs --plain-ips     if nothing connects: lets WebRTC use plain local addresses
//
// Run it through the queue (it starts browsers). It uses invented demo data only: the public relays see a hashed
// room name, encrypted connection offers and this computer's IP address. It opens no window and touches no profile
// of the person: every browser gets an empty profile in the temp folder, removed at the end.
// It needs no test library: the browsers are driven over their own debugging port.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const args = process.argv.slice(2)
const tries = args.includes('--tries') ? Number(args[args.indexOf('--tries') + 1]) : 0
const plainIps = args.includes('--plain-ips')
const samePage = args.includes('--same-page')
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
if (!EDGE) { console.error('Microsoft Edge was not found.'); process.exit(2) }

const work = join(tmpdir(), 'lastseen-live-' + process.pid)
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))
const t0 = Date.now()
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's', ...a)
const results = []
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); log(pass ? 'ok  ' : 'FAIL', name, detail) }

const server = await createServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
await server.listen()
const pageUrl = `http://127.0.0.1:${server.httpServer.address().port}/src/circle/live/index.html`

const browsers = new Map()
async function browser(name) {
  const dir = join(work, name)
  mkdirSync(dir, { recursive: true })
  const portFile = join(dir, 'DevToolsActivePort')
  rmSync(portFile, { force: true })
  const child = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio',
    ...(plainIps ? ['--disable-features=WebRtcHideLocalIpsWithMdns'] : []), 'about:blank'], { stdio: 'ignore' })
  for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100)
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0])
  const b = { name, child, port }
  browsers.set(name, b)
  return b
}
async function closeBrowser(name) {
  const b = browsers.get(name)
  if (!b) return
  browsers.delete(name)
  const gone = new Promise((done) => b.child.once('exit', done))
  try {
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${b.port}/json/version`)).json()
    const ws = new WebSocket(webSocketDebuggerUrl)
    await new Promise((done) => { ws.onopen = done; ws.onerror = done })
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
  } catch { /* already gone */ }
  await Promise.race([gone, sleep(5000)])
  if (b.child.exitCode === null) b.child.kill() // only the process this script started
  await sleep(500)
}

/** A tab on the test page. `call('ls.whereIs("llaves")')` runs in the page and returns its JSON. */
async function tab(b, label) {
  const target = await (await fetch(`http://127.0.0.1:${b.port}/json/new?${encodeURIComponent(pageUrl)}`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = () => fail(new Error('no debugging connection')) })
  let next = 0
  const waiting = new Map()
  const errors = []
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id) }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
  }
  const send = (method, params = {}) => new Promise((done) => { const id = ++next; waiting.set(id, done); ws.send(JSON.stringify({ id, method, params })) })
  await send('Runtime.enable')
  const call = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.result?.exceptionDetails) throw new Error(`${label}: ${expression.slice(0, 80)}: ${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}`)
    return r.result?.result?.value
  }
  for (let i = 0; i < 300; i++) { if (await call('typeof ls').catch(() => '') === 'object') break; await sleep(100) }
  if (await call('typeof ls') !== 'object') throw new Error(label + ': the test page did not load: ' + errors.join(' | '))
  const reload = async () => {
    await send('Page.reload')
    await sleep(300)
    for (let i = 0; i < 300; i++) { if (await call('typeof ls').catch(() => '') === 'object') return; await sleep(100) }
    throw new Error(label + ': the test page did not load again')
  }
  return { call, errors, label, reload }
}
const q = (v) => JSON.stringify(v)
async function until(what, ms, check) {
  const start = Date.now()
  let last
  while (Date.now() - start < ms) {
    try { last = await check(); if (last) return { value: last, ms: Date.now() - start } } catch (e) { last = String(e) }
    await sleep(250)
  }
  throw new Error(`waited ${ms / 1000} s for: ${what}`)
}
const secs = (ms) => (ms / 1000).toFixed(1) + ' s'

/** One person joins through an invitation; both screens must show the same six digits before the owner says yes. */
async function invite(owner, joiner, name, kind) {
  const link = await owner.call(`ls.invite('member')`)
  await joiner.call(`ls.join(${q(link)}, ${q(name)}, ${q(kind)}, 180000)`)
  const asked = await until(`${name}'s request reaches the owner`, 150_000, () => owner.call('ls.asked()'))
  const mine = await joiner.call('ls.joining()')
  ok(`${name}: the same six digits on both screens`, /^\d{3} \d{3}$/.test(asked.value.code) && asked.value.code === mine.code && asked.value.name === name, `after ${secs(asked.ms)}`)
  await owner.call('ls.answer(true)')
  const done = await until(`${name} is let in`, 60_000, async () => { const j = await joiner.call('ls.joining()'); if (j.error) throw new Error(j.error); return j.done && j })
  await joiner.call(`ls.connect(${q(kind)})`)
  const met = await until(`${name} and the owner see each other`, 90_000, async () => (await joiner.call('ls.peers()')).length > 0 && (await owner.call('ls.peers()')).includes(name))
  ok(`${name}: joined and connected`, true, `keys ${done.value.alg}, let in after ${secs(done.ms)}, connected after ${secs(met.ms)}`)
}

let failed = false
try {
  const [bA, bB, bC] = await Promise.all([browser('A'), browser('B'), browser('C')])
  const A = await tab(bA, 'A'); let B = await tab(bB, 'B'); const C = await tab(bC, 'C')
  const startA = await A.call('ls.start()')
  await B.call(`ls.start('p256')`) // the fallback for browsers without Ed25519, forced
  await C.call('ls.start()')
  const made = await A.call(`ls.create('Casa de prueba', 'Ana')`)
  ok('keys made in the browser', made.alg === startA.best, `this Edge does ${startA.best}; A uses ${made.alg}, B is forced to p256`)
  await A.call(`ls.connect('rtc')`)

  if (tries) {
    await invite(A, C, 'Caro', 'rtc')
    const times = []
    for (let i = 1; i <= tries; i++) {
      if (samePage) { await A.call('ls.disconnect()'); await C.call('ls.disconnect()'); await sleep(1500) } else {
        await Promise.all([A.reload(), C.reload()])
        for (const t of [A, C]) { await t.call('ls.start()'); await t.call(`ls.open(${q(made.id)})`) }
      }
      await A.call(`ls.connect('rtc')`); await C.call(`ls.connect('rtc')`)
      try {
        const met = await until('the two find each other', 60_000, async () => (await A.call('ls.peers()')).includes('Caro') && (await C.call('ls.peers()')).includes('Ana'))
        times.push(met.ms); log(`try ${i}: connected after ${secs(met.ms)}`)
      } catch { times.push(null); log(`try ${i}: not connected within 60 s`, q(await A.call('ls.events()')), q(await C.call('ls.events()'))) }
    }
    const good = times.filter((t) => t !== null).sort((a, b) => a - b)
    ok(`found each other in ${good.length} of ${tries} tries`, good.length === tries, good.length ? `fastest ${secs(good[0])}, median ${secs(good[Math.floor(good.length / 2)])}, slowest ${secs(good[good.length - 1])}` : '')
  } else {
    await invite(A, B, 'Beto', 'rtc')
    const bAlg = (await B.call('ls.joining()')).alg
    ok('a P-256 member in a circle of Ed25519 members', bAlg === 'p256', `B signs with ${bAlg}`)

    // Both ways, with a picture.
    const keys = await A.call(`ls.putThing('Llaves de prueba')`)
    const first = await A.call(`ls.report(${q(keys)}, 'left', 1, 1, 300000)`)
    const seen = await until('B is told where the keys are', 60_000, async () => { const w = await B.call(`ls.whereIs('¿dónde están las llaves?')`); return w.state === 'measured' && w }, )
    ok('A to B: a sighting', seen.value.room === 'kitchen' && seen.value.who === 'Ana', `after ${secs(seen.ms)}`)
    const pic = await until('the picture arrives', 60_000, async () => (await B.call(`ls.pictureSize(${q(first.picture)})`)) === 300000)
    ok('A to B: a picture of 300 000 bytes, kept in IndexedDB', true, `after ${secs(pic.ms)}`)
    await B.call(`ls.report(${q(keys)}, 'took')`)
    const back = await until('A learns that B took them', 60_000, async () => { const w = await A.call(`ls.whereIs('llaves')`); return w.state === 'with-somebody' && w })
    ok('B to A: "took"', back.value.who === 'Beto', `after ${secs(back.ms)}`)

    // A private room must not arrive.
    const ring = await A.call(`ls.putThing('Anillo de prueba')`)
    await A.call(`ls.report(${q(ring)}, 'left', 11, 1, 20000, 'nota-privada-xyz')`)
    await A.call(`ls.report(${q(keys)}, 'left', 2, 2, 0, 'marca-publica-1')`)
    await until('the later public report reaches B', 60_000, () => B.call(`ls.holds('marca-publica-1')`))
    const ringB = await B.call(`ls.whereIs('anillo')`)
    ok('the private room did not arrive', !(await B.call(`ls.holds('nota-privada-xyz')`)) && ringB.state === 'unknown' && ringB.reason === 'never-seen' && q(await B.call('ls.rooms()')) === q(['kitchen']),
      `B holds ${await B.call('ls.count()')} entries, A ${await A.call('ls.count()')}; B is told: ${ringB.state}/${ringB.reason}`)

    await invite(A, C, 'Caro', 'rtc')

    // One side away (its browser closed), both write, it comes back.
    await closeBrowser('B')
    await A.call(`ls.report(${q(keys)}, 'left', 3, 3, 0, 'mientras-no-estabas')`)
    B = await tab(await browser('B'), 'B')
    const again = await B.call('ls.start()')
    const houseId = again.houses[0]?.id
    const opened = houseId ? await B.call(`ls.open(${q(houseId)})`) : {}
    ok('after closing the browser the house is still there', again.houses.length === 1 && opened.me === 'Beto' && opened.alg === 'p256' && (await B.call(`ls.pictureSize(${q(first.picture)})`)) === 300000, 'entries, keys and the picture read back from IndexedDB')
    await B.call(`ls.report(${q(keys)}, 'seen', 1, 2, 0, 'escrito-sin-conexion')`)
    await B.call(`ls.connect('rtc')`)
    const caught = await until('B catches up and A gets what B wrote', 90_000, async () => (await B.call(`ls.holds('mientras-no-estabas')`)) && (await A.call(`ls.holds('escrito-sin-conexion')`)))
    ok('away and back: both sides catch up', true, `after ${secs(caught.ms)}`)
    await until('the third device has it too', 60_000, () => C.call(`ls.holds('escrito-sin-conexion')`))
    ok('three devices hold the same', true)

    // Tabs of one browser.
    const A2 = await tab(bA, 'A2')
    await A2.call('ls.start()'); await A2.call(`ls.open(${q(made.id)})`)
    await A2.call(`ls.connect('tabs')`); await A.call(`ls.connect('tabs')`)
    await sleep(500)
    await A2.call(`ls.report(${q(keys)}, 'seen', 1, 1, 0, 'por-la-otra-pestana')`)
    const tabs = await until('the other tab gets it', 20_000, () => A.call(`ls.holds('por-la-otra-pestana')`))
    ok('BroadcastChannel: two tabs of one browser', true, `after ${secs(tabs.ms)}`)

    // The file, between real browsers.
    await C.call('ls.disconnect()')
    await A.call(`ls.report(${q(keys)}, 'left', 2, 3, 0, 'solo-por-archivo')`)
    const file = await A.call(`ls.fileFor('Caro')`)
    const took = await C.call(`ls.takeFile(${q(file)})`)
    ok('the file: exported in one browser, imported in another', took.entries >= 1 && (await C.call(`ls.holds('solo-por-archivo')`)), `${file.length} bytes, ${took.entries} new entries`)
    await C.call(`ls.connect('rtc')`)
    await until('C is back', 90_000, async () => (await A.call('ls.peers()')).includes('Caro'))

    // Removal of a member.
    await A.call('ls.events()'); await B.call('ls.events()')
    await A.call(`ls.revoke('Beto')`)
    const told = await until('B learns that it was removed', 60_000, async () => (await B.call('ls.me()')) === null)
    ok('removal: the removed device is told and shows nothing', (await B.call(`ls.whereIs('llaves')`)).reason === 'not-allowed', `after ${secs(told.ms)}`)
    await A.call(`ls.report(${q(keys)}, 'left', 1, 3, 0, 'despues-de-quitar')`)
    const after = await until('the remaining member still gets new entries, at the new meeting place', 120_000, () => C.call(`ls.holds('despues-de-quitar')`))
    await sleep(8000)
    ok('removal: the circle moved and goes on; nothing new reaches the removed device', !(await B.call(`ls.holds('despues-de-quitar')`)) && q(await A.call('ls.members()')) === q(['Ana', 'Caro']), `C had it after ${secs(after.ms)}; B still holds its old ${await B.call('ls.count()')} entries`)

    const usage = await A.call('ls.usage()')
    log('storage on A:', q(usage))
    for (const t of [A, B, C, A2]) if (t.errors.length) ok(`no errors in page ${t.label}`, false, t.errors.join(' | '))
  }
} catch (e) {
  failed = true
  log('STOPPED:', e?.message ?? e)
} finally {
  for (const name of [...browsers.keys()]) await closeBrowser(name)
  await server.close()
  for (let i = 0; i < 10; i++) { try { rmSync(work, { recursive: true, force: true }); break } catch { await sleep(500) } }
}
const bad = results.filter((r) => !r.pass)
console.log(`\n${results.length - bad.length} of ${results.length} checks passed${failed ? ', and the walk stopped early' : ''}.`)
process.exit(failed || bad.length ? 1 : 0)
