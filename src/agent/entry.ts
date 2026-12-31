// The module the runtime loads (through public/site-actions.js and public/bridge/bridge-actions.js).
// It must never import the store, the circle or the app: the bridge frame runs it on this origin for other sites.
import type { HouseTools } from './house-tools'
import { bridgeActions, siteActions, type ActionsFacade } from './actions'
import { fakeHouse } from './fake-house'

interface Shared { tools?: HouseTools }
const shared = (): Shared => {
  const g = globalThis as { __lastseen?: Shared }
  return (g.__lastseen ??= {})
}

/** The app hands its tools over here; without them the page answers from the demo house, and says so. */
export const setHouseTools = (tools: HouseTools | undefined): void => { shared().tools = tools }
let demo: HouseTools | undefined
export const currentTools = (): HouseTools => shared().tools ?? (demo ??= fakeHouse())
export const usingDemoFallback = (): boolean => !shared().tools

export function registerActions(actions: ActionsFacade): void {
  for (const action of siteActions(currentTools)) actions.register(action)
}

/** For bridge/bridge-actions.js: a member of the demo house who may not see its private room. */
export function registerBridgeActions(actions: ActionsFacade): void {
  let house: HouseTools | undefined
  for (const action of bridgeActions(() => (house ??= fakeHouse({ as: 'm-beto' })))) actions.register(action)
}
