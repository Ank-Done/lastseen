// The site actions: what the agents can call, with their JSON Schemas and effects.
// Each one goes through HouseTools (rights are checked behind it) and returns facts from facts.ts.
import type { HouseTools } from './house-tools'
import { ABOUT, guideFact, landmarksFact, previewFact, rightsFact, thingsFact, trailFact, whereFact, youFact } from './facts'

export type Effect = 'read' | 'write' | 'irreversible'
export interface ActionDefinition {
  name: string
  description: string
  effect: Effect
  inputSchema: Record<string, unknown>
  availability?: 'local-only' | 'bridge'
  callerOrigins?: string[]
  timeoutMs?: number
  slyData?: { reads?: string[]; writes?: string[] }
  execute(args: Record<string, unknown>, context?: unknown): Promise<unknown>
}
export interface ActionsFacade { register(definition: ActionDefinition): unknown }

const noInput = { type: 'object', properties: {}, additionalProperties: false }
const thingInput = {
  type: 'object', additionalProperties: false, required: ['thing'],
  properties: { thing: { type: 'string', minLength: 1, maxLength: 80, description: 'Id of a thing from list_things, or the name the visitor used, in any language.' } },
}
/** The shop this site may ask, with the link to its page, as networks/build.mjs wrote it into the manifest. */
async function partnerShop(): Promise<{ name: string; page: string } | null> {
  if (typeof document === 'undefined') return null
  try {
    const manifest = (await (await fetch(new URL('../agent-manifest.json', import.meta.url))).json()) as { x_lastseen?: { partner_shop?: { name?: unknown; page?: unknown } } }
    const shop = manifest.x_lastseen?.partner_shop
    return typeof shop?.name === 'string' && typeof shop.page === 'string' ? { name: shop.name, page: shop.page } : null
  } catch {
    return null
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The actions of the page. `tools` is asked for at every call, so the app can change house or member. */
export function siteActions(tools: () => HouseTools, clock: () => number = Date.now): ActionDefinition[] {
  const rooms = async () => (await tools().myRights()).rooms
  return [
    {
      name: 'about_lastseen', effect: 'read', inputSchema: noInput,
      description: 'What Lastseen is, how it words its answers and what it keeps private. Call it when the visitor or another site asks what this site is or does.',
      execute: async () => ({ ...ABOUT, partnerShop: await partnerShop() }),
    },
    {
      name: 'my_rights', effect: 'read', inputSchema: noInput, slyData: { writes: ['lastseen_private'] },
      description: 'Who the visitor is in this house, their role, the rooms they may know about, whether rooms are hidden from them, what they may do, and whether this is the demo house. Call it before saying what may or may not be told, and to get room ids.',
      execute: async () => {
        const report = await tools().myRights()
        // Private context: ids stay in the runtime's sly_data, outside every model message and every partner call.
        return { ...rightsFact(report), sly_data: { lastseen_private: { memberId: report.member.id, houseId: report.house.id } } }
      },
    },
    {
      name: 'list_things', effect: 'read',
      inputSchema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', maxLength: 80, description: 'Optional words to filter by name.' } } },
      description: 'The registered things the visitor may know about, with ids, names, other names and how sure the last place is. Call it to find the id of a thing or when a name is not found.',
      execute: async (args) => {
        const t = tools()
        const [rows, rights] = await Promise.all([t.listThings(str(args.text) ? { text: str(args.text) } : undefined), t.myRights()])
        return thingsFact(rows, rights.rooms, clock(), rights.house.demo)
      },
    },
    {
      name: 'where_is', effect: 'read', inputSchema: thingInput,
      description: 'Where one thing was last seen: certainty (measured, estimated, with-somebody, ask-which or unknown), room, nearest landmark, height, doubt in metres, how the place was found out and how long ago. Changes nothing. Call it in every turn that asks where something is: places change.',
      execute: async (args) => {
        const t = tools()
        const [answer, marks, you] = await Promise.all([t.whereIs(str(args.thing)), t.listLandmarks(), t.whereAmI()])
        return whereFact(answer, marks, you, clock())
      },
    },
    {
      name: 'who_had_it', effect: 'read',
      inputSchema: { ...thingInput, properties: { ...thingInput.properties, limit: { type: 'integer', minimum: 1, maximum: 20, description: 'How many entries, newest first. Default 5.' } } },
      description: 'The signed record of one thing, newest first: who reported seeing, taking or leaving it, when and in which room. It is a record of reports, not proof. Call it when the visitor asks who had, took or moved something.',
      execute: async (args) => trailFact(await tools().whoHadIt(str(args.thing), typeof args.limit === 'number' ? args.limit : 5), clock()),
    },
    {
      name: 'list_landmarks', effect: 'read', inputSchema: noInput,
      description: 'The wall marks and fixed furniture with a known place, by room. Call it to describe a place in words.',
      execute: async () => landmarksFact(await tools().listLandmarks()),
    },
    {
      name: 'where_am_i', effect: 'read', inputSchema: noInput,
      description: 'Where the visitor\'s phone is in the house, if anything measured it. Never turns the camera on. Call it before giving directions from where the visitor stands.',
      execute: async () => youFact(await tools().whereAmI(), await rooms()),
    },
    {
      name: 'show_on_map', effect: 'write',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          thing_id: { type: 'string', maxLength: 80, description: 'Id of a thing from list_things or where_is.' },
          room_id: { type: 'string', maxLength: 80, description: 'Id of a room from my_rights.' },
        },
      },
      description: 'Call it only when the visitor asks to see a thing or a room. Turns the house view on the page to it and marks it. Give thing_id or room_id, not both. Only moves the view; the visitor can move it back.',
      execute: async (args) => {
        const thingId = str(args.thing_id), roomId = str(args.room_id)
        if (!!thingId === !!roomId) return { ok: false, reason: 'Give thing_id or room_id, exactly one.', field: 'thing_id' }
        const shown = await tools().showOnMap(thingId ? { thingId } : { roomId })
        return shown.ok ? { ok: true, shown: shown.shown, room: shown.room ? shown.room.name : null } : shown
      },
    },
    {
      name: 'start_guide', effect: 'write',
      inputSchema: { type: 'object', additionalProperties: false, required: ['thing_id'], properties: { thing_id: { type: 'string', minLength: 1, maxLength: 80, description: 'Id of a thing whose place is measured or estimated.' } } },
      description: 'Call it only when the visitor asks to be led to a thing. Opens the guide on the page: the map, and an arrow in the camera view once the visitor allows the camera on the page itself. Returns the room, the doubt and the distance if the phone knows where it is. The visitor closes it on the page or with stop_guide.',
      execute: async (args) => {
        const status = await tools().startGuide(str(args.thing_id))
        return status.ok ? guideFact(status) : status
      },
    },
    {
      name: 'stop_guide', effect: 'write', inputSchema: noInput,
      description: 'Call it only when the visitor asks to stop being led. Closes the guide on the page.',
      execute: async () => tools().stopGuide(),
    },
    {
      name: 'report_sighting', effect: 'irreversible',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['thing_id', 'what'],
        properties: {
          thing_id: { type: 'string', minLength: 1, maxLength: 80, description: 'Id of a thing from list_things.' },
          what: { type: 'string', enum: ['seen', 'took', 'left'], description: 'seen: it lies there. took: the visitor has it now. left: the visitor put it there.' },
          room_id: { type: 'string', maxLength: 80, description: 'Id of a room from my_rights. Needed for seen and left.' },
          note: { type: 'string', maxLength: 200, description: 'A few words the visitor wants in the record.' },
        },
      },
      description: 'Call it only when the visitor asks to record that they saw, took or left a thing. Writes an entry signed with the visitor\'s name into the record that everybody in the circle can read; it can be corrected later but not erased. The browser asks the visitor to confirm, so do not ask them yourself. A report in words is stored as an estimate, never as measured.',
      execute: async (args) => {
        const report = {
          thingId: str(args.thing_id), what: args.what as 'seen' | 'took' | 'left',
          ...(str(args.room_id) ? { roomId: str(args.room_id) } : {}), ...(str(args.note) ? { note: str(args.note) } : {}),
        }
        const done = await tools().reportSighting(report)
        if (!done.ok) return done
        const preview = await tools().checkSighting(report)
        return { ok: true, recorded: preview.ok ? previewFact(preview) : { thing: report.thingId, what: report.what }, entryId: done.sighting.id }
      },
    },
  ]
}

/** Names offered to agents as website_<name>: keep in step with agent-manifest.json actions.agentTools. */
export const AGENT_TOOLS = [
  'about_lastseen', 'my_rights', 'list_things', 'where_is', 'who_had_it', 'list_landmarks', 'where_am_i',
  'show_on_map', 'start_guide', 'stop_guide', 'report_sighting',
] as const

/** What other agent sites may call through the bridge: reads only, over the demo house only. */
export const SHARED_WITH_OTHER_SITES = ['about_lastseen', 'my_rights', 'list_things', 'where_is', 'list_landmarks'] as const

export function bridgeActions(demoTools: () => HouseTools, clock: () => number = Date.now): ActionDefinition[] {
  return siteActions(demoTools, clock)
    .filter((action) => (SHARED_WITH_OTHER_SITES as readonly string[]).includes(action.name))
    .map((action) => {
      if (action.effect !== 'read') throw new Error(`Only reads are shared: ${action.name}`)
      const { slyData: _private, ...shared } = action
      return {
        ...shared,
        description: `${action.description} For other sites this answers about the demo house only, whose data is invented.`,
        availability: 'bridge' as const,
        // Every site may ask: the answers hold only what the public page shows about the demo house.
        callerOrigins: ['*'],
        execute: async (args: Record<string, unknown>) => {
          const result = (await action.execute(args)) as Record<string, unknown>
          const { sly_data: _never, ...facts } = result
          return facts
        },
      }
    })
}
