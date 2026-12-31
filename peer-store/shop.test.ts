// Quillbrook Market: the shelf plan's rules, its actions, and what its bridge shares with other sites.
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const site = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site')
// Plain JavaScript of another site: loaded by URL, not type-checked here.
const load = (file: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(path.join(site, file)).href)
const json = (file: string) => JSON.parse(readFileSync(path.join(site, file), 'utf8'))

describe('Quillbrook Market', () => {
  let shopJs: any, actionsJs: any, bridgeJs: any, kernel: any, registryJs: any
  beforeAll(async () => {
    ;[shopJs, actionsJs, bridgeJs, kernel, registryJs] = await Promise.all(['shop.js', 'site-actions.js', 'bridge/bridge-actions.js', 'runtime/kernel.js', 'runtime/actions.js'].map(load))
  })

  it('finds products in English and Spanish and says the shelf, not the stock', () => {
    const shop = new shopJs.Shop()
    expect(shop.find('pilas').map((p: any) => p.id)).toEqual(['p-aa', 'p-aaa'])
    expect(shop.find('oat milk')[0]).toMatchObject({ id: 'p-oat', aisle: 2, bay: 2, shelfWords: 'middle shelf', price: 44, currency: 'MXN' })
    expect(shop.find('velas')[0].id).toBe('p-candles')
    expect(shop.find('dragon fruit')).toEqual([])
    expect(shop.find('rice')[0].note).toMatch(/not a count/)
  })

  it('gives the way from a sign, and refuses a sign or product it does not have', () => {
    const shop = new shopJs.Shop()
    const way = shop.route('p-aa', 's2')
    expect(way.steps.map((s: any) => s.metres)).toEqual([12, 2.5, 0])
    expect(way.steps[0].do).toMatch(/go right along the front walk to aisle 5/)
    expect(way.totalMetres).toBe(14.5)
    expect(shop.route('p-aa', '').from).toMatchObject({ sign: 'S1', assumed: true })
    expect(shop.route('p-aa', 'S9')).toMatchObject({ ok: false, field: 'sign' })
    expect(shop.route('p-nothing', 'S1')).toMatchObject({ ok: false, field: 'product_id' })
  })

  it('has a valid network whose actions match the manifest', () => {
    const manifest = json('agent-manifest.json')
    const config = json('quillbrook_market.network.json')
    const network = new kernel.AgentNetwork(config, 'quillbrook_market')
    expect(kernel.validateNetwork(network).errors).toEqual([])
    expect(network.findFrontMan()).toBe('aisle_desk')
    const shop = new shopJs.Shop()
    const names = actionsJs.ShopActions.definitions(() => shop, () => null).map((a: any) => a.name)
    expect([...manifest.actions.agentTools].sort()).toEqual([...names].sort())
    expect(manifest.networks[0].sample_queries).toEqual(config.metadata.sample_queries)
    // The shop calls nobody: it cannot ask anything about a home.
    expect(manifest.allowed_peers).toEqual([])
    expect(manifest.peer_policy.mode).toBe('closed')
    expect(JSON.stringify(config)).not.toMatch(/https?:\/\//)
  })

  it('shares only reads with other sites, takes nothing about the caller, and works without a page', async () => {
    const registry = new registryJs.ActionRegistry()
    const scope = { base: 'http://localhost:8792', network: 'quillbrook_market' }
    const shared: any[] = []
    bridgeJs.registerActions({ register: (definition: any) => { shared.push(definition); return registry.register(scope, definition) } })
    expect(shared.map((a) => a.name)).toEqual(['shop_info', 'find_product', 'list_aisles', 'route_from_sign'])
    for (const action of shared) {
      expect(action.effect).toBe('read')
      expect(action.availability).toBe('bridge')
      expect(action.callerOrigins).toEqual(['*'])
      expect(JSON.stringify(action.inputSchema)).not.toMatch(/name|email|phone|address|house|home/i)
    }
    const route = await shared.find((a) => a.name === 'route_from_sign').execute({ product_id: 'p-coin', sign: 'S3' })
    expect(route).toMatchObject({ ok: true, from: { sign: 'S3' } })
    expect(route).not.toHaveProperty('path')
    for (const file of ['shop.js', 'site-actions.js', 'bridge/bridge-actions.js']) {
      expect(readFileSync(path.join(site, file), 'utf8'), file).not.toMatch(/fetch\(|XMLHttpRequest|localStorage|indexedDB|cookie|sendBeacon/)
    }
  })
})
