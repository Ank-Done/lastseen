// Built to the fixed address agent/actions.js (see vite.config.ts). The runtime loads the site's actions from
// there by URL, and assistant.html mounts the panel from there.
export { registerActions, registerBridgeActions, setHouseTools } from './entry'
export { mountAssistant } from './index'
export { fakeHouse } from './fake-house'
