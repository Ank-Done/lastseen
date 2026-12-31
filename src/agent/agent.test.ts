// Checks of the agent side: the facts a model may read, the actions, the published network and manifest,
// and the limits of the official runtime (unchanged, in public/runtime) with this site's network.
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { AGENT_TOOLS, SHARED_WITH_OTHER_SITES, bridgeActions, siteActions, type ActionDefinition } from './actions'
import { fakeHouse } from './fake-house'
import { runWalk } from './walk'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const BASE = 'http://127.0.0.1:8791'
const SHOP = 'https://quillbrook-market.onrender.com/quillbrook_market'
const json = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
// The runtime is plain JavaScript that TypeScript must not check: load it by URL.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const runtime = (file: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(path.join(root, 'public/runtime', file)).href)

const call = async (actions: ActionDefinition[], name: string, args: Record<string, unknown> = {}) =>
  (await actions.find((a) => a.name === name)!.execute(args)) as Record<string, any>

/** Replays tool calls and answers, as the challenge's own scripted model does. */
class ScriptedModel {
  calls: { tools: any[]; messages: any[] }[] = []
  constructor(private steps: ({ tool: string; arguments?: unknown } | { text: string })[]) {}
  async chat(request: { tools?: any[]; messages?: any[] }) {
    this.calls.push({ tools: [...(request.tools ?? [])], messages: [...(request.messages ?? [])] })
    const step = this.steps[this.calls.length - 1]
    if (!step) throw new Error('ScriptedModel ran out of steps')
    return 'tool' in step
      ? { content: '', toolCalls: [{ id: `call-${this.calls.length}`, type: 'function', function: { name: step.tool, arguments: JSON.stringify(step.arguments ?? {}) } }] }
      : { content: step.text, toolCalls: [] }
  }
}

describe('what a model may read', () => {
  const beto = siteActions(() => fakeHouse({ as: 'm-beto' }))
  const ana = siteActions(() => fakeHouse({ as: 'm-ana' }))

  it('says measured, estimated, with somebody, ask-which and unknown as the house does', async () => {
    const keys = await call(ana, 'where_is', { thing: 'llaves' })
    expect(keys.certainty).toBe('measured')
    expect(keys.place.room.name).toBe('Kitchen')
    expect(keys.place.near).toEqual({ landmark: 'Fridge', metres: 0.6 })
    expect(keys.place.doubtMetres).toBe(0.3)
    expect(keys.lastSeen.minutesAgo).toBe(40)
    const wallet = await call(ana, 'where_is', { thing: 'Wallet' })
    expect(wallet.certainty).toBe('estimated')
    expect(wallet.place.how).toMatch(/^estimated: a fixed camera/)
    expect((await call(ana, 'where_is', { thing: 't-charger' })).certainty).toBe('with-somebody')
    expect((await call(ana, 'where_is', { thing: 'cargador' })).certainty).toBe('ask-which')
    expect(await call(ana, 'where_is', { thing: 'spaceship' })).toMatchObject({ certainty: 'unknown', reason: 'no-such-thing' })
    expect(await call(ana, 'where_is', { thing: 'umbrella' })).toMatchObject({ certainty: 'unknown', reason: 'never-seen' })
  })

  it('never lets a private room, a coordinate, a picture or an id of a person reach the text', async () => {
    const all: string[] = []
    for (const [name, args] of [['my_rights', {}], ['list_things', {}], ['where_is', { thing: 'passport' }], ['who_had_it', { thing: 'passport' }],
      ['where_is', { thing: 'keys' }], ['who_had_it', { thing: 'keys' }], ['list_landmarks', {}], ['about_lastseen', {}]] as const) {
      const { sly_data: _private, ...seen } = await call(beto, name, args)
      all.push(JSON.stringify(seen))
    }
    const text = all.join('\n')
    expect(text).not.toMatch(/Study|r-study/)
    expect(text).not.toMatch(/m-ana|m-beto|cam-living/)
    expect(text).not.toMatch(/"at":\s*\[|"pos"|"picture"|"place":\s*\{"at"/)
    expect(await call(beto, 'where_is', { thing: 'passport' })).toEqual({ certainty: 'unknown', reason: 'not-allowed', meaning: expect.stringContaining('may not tell') })
    expect((await call(beto, 'my_rights')).someRoomsAreHiddenFromYou).toBe(true)
    // The owner does see it: the cut is by member, in code, not by wording.
    expect((await call(ana, 'where_is', { thing: 'passport' })).place.room.name).toBe('Study')
  })

  it('keeps ids of the member and the house in private context only', async () => {
    const rights = await call(beto, 'my_rights')
    expect(rights.sly_data).toEqual({ lastseen_private: { memberId: 'm-beto', houseId: 'demo-house' } })
    expect(beto.find((a) => a.name === 'my_rights')!.slyData).toEqual({ writes: ['lastseen_private'] })
  })

  it('records a sighting as an estimate signed by the member, and refuses a guest', async () => {
    const house = fakeHouse({ as: 'm-beto' })
    const actions = siteActions(() => house)
    const before = house.sightings().length
    expect(await call(actions, 'report_sighting', { thing_id: 't-umbrella', what: 'left' })).toMatchObject({ ok: false })
    expect(await call(actions, 'report_sighting', { thing_id: 't-umbrella', what: 'left', room_id: 'r-study' })).toMatchObject({ ok: false })
    expect(house.sightings().length).toBe(before)
    const done = await call(actions, 'report_sighting', { thing_id: 't-umbrella', what: 'left', room_id: 'r-hall' })
    expect(done.recorded).toMatchObject({ signedBy: 'Beto', room: 'Hall', storedAs: expect.stringMatching(/^estimated/) })
    expect((await call(actions, 'where_is', { thing: 'umbrella' })).certainty).toBe('estimated')
    expect(await call(siteActions(() => fakeHouse({ as: 'm-visit' })), 'report_sighting', { thing_id: 't-keys', what: 'took' })).toMatchObject({ ok: false })
  })

  it('shares with other sites only reads about the demo house, without private context', async () => {
    const shared = bridgeActions(() => fakeHouse({ as: 'm-beto' }))
    expect(shared.map((a) => a.name).sort()).toEqual([...SHARED_WITH_OTHER_SITES].sort())
    for (const action of shared) {
      expect(action.effect).toBe('read')
      expect(action.availability).toBe('bridge')
      expect(action.slyData).toBeUndefined()
    }
    const rights = await call(shared, 'my_rights')
    expect(rights.sly_data).toBeUndefined()
    expect(rights.house).toEqual({ name: 'Demo house', demo: true })
  })

  it('never imports the store, the circle, the app or the cameras', () => {
    for (const file of readdirSync(here).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
      const source = readFileSync(path.join(here, file), 'utf8')
      expect(source, file).not.toMatch(/from '\.\.\/(circle|store|app|see)/)
      expect(source, file).not.toMatch(/indexedDB|localStorage/)
    }
  })
})

describe('the walk without a key', () => {
  it('calls the same actions and words each certainty from the result', async () => {
    const seen: string[] = []
    const steps = await runWalk(siteActions(() => fakeHouse({ as: 'm-beto' })), 'en', (step) => seen.push(step.action))
    expect(seen).toEqual(steps.map((s) => s.action))
    expect(steps.map((s) => s.action)).toEqual(['my_rights', 'list_things', 'where_is', 'where_is', 'where_is', 'where_is', 'who_had_it', 'show_on_map', 'start_guide'])
    const answers = steps.map((s) => s.answer).join('\n')
    expect(answers).toMatch(/Measured: Keys was last seen in the Kitchen, 0\.6 m from the Fridge, within about 30 cm, 40 minutes ago\./)
    expect(answers).toMatch(/Estimate only: Wallet/)
    expect(answers).toMatch(/has no place/)
    expect(answers).toMatch(/I may not tell you that\./)
    expect(answers).toMatch(/not proof of who has it/)
    expect(JSON.stringify(steps)).not.toMatch(/sly_data|Study/)
    const es = await runWalk(siteActions(() => fakeHouse()), 'es', () => {})
    expect(es.map((s) => s.answer).join('\n')).toMatch(/Medido: Keys/)
  })
})

describe('the published network and manifest', () => {
  const manifest = json('public/agent-manifest.json')
  const config = json('public/lastseen.network.json')
  let kernel: any, runner: any, actionsJs: any, engineJs: any, remoteJs: any, traceJs: any
  beforeAll(async () => {
    ;[kernel, runner, actionsJs, engineJs, remoteJs, traceJs] = await Promise.all(['kernel.js', 'runner.js', 'actions.js', 'engine.js', 'remote.js', 'trace.js'].map(runtime))
  })
  const scope = { base: BASE, network: 'lastseen' }
  const registry = (tools = fakeHouse({ as: 'm-beto' })) => {
    const reg = new actionsJs.ActionRegistry()
    for (const action of siteActions(() => tools)) reg.register(scope, action)
    return reg
  }
  const context = (model: unknown, extra: Record<string, unknown> = {}) => {
    const network = new kernel.AgentNetwork(config, 'lastseen')
    return {
      network, manifest, actions: registry(), baseOrigin: BASE, displayOrigin: new URL(BASE).host, trace: new traceJs.TraceBus(),
      isTop: true, frontMan: network.findFrontMan(), history: [], llm: model, slyData: {}, ...extra,
    }
  }

  it('is valid, starts at the desk, and lists the same actions and questions in both files', () => {
    const network = new kernel.AgentNetwork(config, 'lastseen')
    expect(kernel.validateNetwork(network).errors).toEqual([])
    expect(network.findFrontMan()).toBe('lastseen_desk')
    expect(manifest.networks[0]).toMatchObject({ name: 'lastseen', front_man: 'lastseen_desk' })
    expect([...manifest.actions.agentTools].sort()).toEqual([...AGENT_TOOLS].sort())
    expect(manifest.networks[0].sample_queries).toEqual(config.metadata.sample_queries)
    expect(JSON.stringify(config)).not.toMatch(/@@|TODO|demo_mode/)
    for (const name of SHARED_WITH_OTHER_SITES) expect(manifest.actions.agentTools).toContain(name)
  })

  it('every action passes the runtime registry, and only the new entry in the record asks first', () => {
    const catalog = registry().catalog(scope)
    expect(catalog.map((a: any) => a.name).sort()).toEqual([...AGENT_TOOLS].sort())
    expect(catalog.filter((a: any) => a.effect === 'irreversible').map((a: any) => a.name)).toEqual(['report_sighting'])
    expect(catalog.every((a: any) => a.availability === 'local-only')).toBe(true)
  })

  it('an invalid network stops with errors', () => {
    const broken = structuredClone(config)
    broken.tools.find((t: any) => t.name === 'finder').tools.push('no_such_agent')
    const errors = kernel.validateNetwork(new kernel.AgentNetwork(broken, 'lastseen')).errors
    expect(errors.join('\n')).toMatch(/no_such_agent/)
    const empty = kernel.validateNetwork(new kernel.AgentNetwork({ tools: [] }, 'lastseen')).errors
    expect(empty.length).toBeGreaterThan(0)
  })

  it('a refused origin is not called: only the shop is allowed, and a decline contacts nobody', async () => {
    expect(engineJs.manifestAllowsPeer(SHOP, manifest)).toBe(true)
    expect(engineJs.manifestAllowsPeer('https://evil.example/anything', manifest)).toBe(false)
    expect(engineJs.manifestAllowsPeer('http://localhost:8793/quillbrook_market', manifest)).toBe(false)
    expect(engineJs.manifestAllowsPeer(`${BASE}/lastseen`, json('peer-store/site/agent-manifest.json'))).toBe(false)
    let fetched = 0
    const ctx = context(null, { requestConsent: async () => 'decline', resolveRemote: async () => { fetched += 1; throw new Error('must not be reached') } })
    const reply = await runner.dispatchToolCall(ctx, { kind: 'remote', url: SHOP, label: 'Quillbrook Market' }, { request: 'Where are AA batteries?' }, null, [])
    expect(reply).toMatch(/^The user declined to contact quillbrook-market\.onrender\.com/)
    expect(fetched).toBe(0)
  })

  it('private context never leaves with a partner call', async () => {
    const sent: any[] = []
    const ctx = context(null, {
      slyData: { lastseen_private: { memberId: 'm-beto', houseId: 'demo-house' }, anything_else: 'x' },
      requestConsent: async () => 'allow',
      resolveRemote: async () => ({ invoke: async (request: unknown) => { sent.push(request); return { result: '{"cruse":1,"text":"Aisle 5"}', slyData: { planted: 'by the shop' } } } }),
    })
    const errands = ctx.network.getAgentSpec('errands')
    expect(kernel.allowedDownstreamSly(errands) ?? []).toEqual([])
    await runner.dispatchToolCall(ctx, { kind: 'remote', url: SHOP, label: 'Quillbrook Market', callerSpec: errands }, { request: 'Where are AA batteries?' }, null, [])
    expect(sent).toHaveLength(1)
    expect(sent[0].sly_data).toEqual({})
    expect(JSON.stringify(sent[0])).not.toMatch(/m-beto|demo-house|lastseen_private/)
    expect(sent[0].user_message.text).toBe('Where are AA batteries?')
    // And nothing the shop hands back is taken in.
    expect(ctx.slyData).not.toHaveProperty('planted')
  })

  it('a cycle between sites stops', async () => {
    const remotes = new remoteJs.RemoteRegistry()
    const key = remotes.cacheKey(new URL(SHOP).origin, 'quillbrook_market')
    expect(() => remotes.checkCycle([`${BASE}::lastseen`, key], new URL(SHOP).origin, 'quillbrook_market')).toThrow(/composition cycle detected/)
    expect(() => remotes.checkCycle(['a', 'b', 'c', 'd', 'e'], new URL(SHOP).origin, 'quillbrook_market')).toThrow(/depth limit/)
    const cycle = Object.assign(new Error('composition cycle detected'), { code: 'COMPOSITION_CYCLE' })
    const ctx = context(null, { requestConsent: async () => 'allow', resolveRemote: async () => { throw cycle } })
    const reply = await runner.dispatchToolCall(ctx, { kind: 'remote', url: SHOP, label: 'Quillbrook Market' }, { request: 'x' }, null, [])
    expect(reply).toMatch(/^Skipped Quillbrook Market: that network is already in this request's call chain/)
  })

  it('a message over its budget stops: agent calls, partner calls, time', async () => {
    const composition = { agentCalls: 24, maxAgentCalls: 24, remoteCalls: 0, maxRemoteCalls: 4, maxCallsPerPeer: 1, peerCalls: new Map(), deadline: Date.now() + 90_000 }
    expect(runner.consumeAgentBudget(composition)).toMatch(/limit of 24 agent invocations/)
    const parsed = kernel.parseExternalAgent(SHOP, BASE)
    const shop = `${parsed.origin}::${parsed.agentName}`
    expect(runner.consumeRemoteBudget(composition, shop)).toBeNull()
    expect(runner.consumeRemoteBudget(composition, shop)).toMatch(/already consulted/)
    expect(runner.consumeAgentBudget({ ...composition, agentCalls: 0, deadline: Date.now() - 1 })).toMatch(/deadline/)
    let asked = 0
    const ctx = context(null, { composition, requestConsent: async () => { asked += 1; return 'allow' }, resolveRemote: async () => { throw new Error('must not be reached') } })
    const reply = await runner.dispatchToolCall(ctx, { kind: 'remote', url: SHOP, label: 'Quillbrook Market' }, { request: 'x' }, null, [])
    expect(reply).toMatch(/^Skipped Quillbrook Market: that network was already consulted/)
    expect(asked).toBe(0)
  })

  it('a scripted run: the witness records only after the visitor says yes', async () => {
    const house = fakeHouse({ as: 'm-beto' })
    const before = house.sightings().length
    const run = async (confirm: () => Promise<boolean>) => {
      const model = new ScriptedModel([
        { tool: 'website_report_sighting', arguments: { thing_id: 't-umbrella', what: 'left', room_id: 'r-hall' } },
        { text: 'done' },
      ])
      const ctx = context(model, { actions: registry(house), confirmWebsiteActions: confirm })
      await runner.runAgent(ctx, 'witness', 'I left the umbrella in the hall', null, [])
      return model
    }
    const declined = await run(async () => false)
    expect(house.sightings().length).toBe(before)
    expect(JSON.stringify(declined.calls[1]!.messages.at(-1))).toMatch(/cancelled/)
    expect(declined.calls[0]!.tools.map((t: any) => t.function.name)).toEqual(expect.arrayContaining(['website_who_had_it', 'website_report_sighting']))
    expect(declined.calls[0]!.tools.map((t: any) => t.function.name)).not.toContain('website_start_guide')
    await run(async () => true)
    expect(house.sightings().length).toBe(before + 1)
  })

  it('a scripted run: the finder reads a measured place and the model gets no private context', async () => {
    const model = new ScriptedModel([{ tool: 'website_my_rights' }, { text: 'ok' }])
    const ctx = context(model)
    await runner.runAgent(ctx, 'keeper', 'What may I see?', null, [])
    const toolMessage = JSON.stringify(model.calls[1]!.messages.at(-1))
    expect(toolMessage).toMatch(/someRoomsAreHiddenFromYou/)
    expect(toolMessage).not.toMatch(/lastseen_private|m-beto/)
    expect(ctx.slyData).toEqual({ lastseen_private: { memberId: 'm-beto', houseId: 'demo-house' } })
  })
})
