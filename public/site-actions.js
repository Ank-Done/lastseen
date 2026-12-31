// Registers this website's actions with the agent runtime (agent-manifest.json, "actions.module").
// The actions themselves are TypeScript in src/agent/, built to agent/actions.js. They reach the house
// only through the HouseTools object that the page hands over, and rights are checked behind that.
let agent;
try {
  agent = await import("./agent/actions.js");
} catch (error) {
  // `vite` in development serves the source instead of the built file.
  agent = await import(/* @vite-ignore */ new URL("./src/agent/published.ts", document.baseURI).href);
}

export const registerActions = agent.registerActions;
