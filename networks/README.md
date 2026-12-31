# The agent side of Lastseen

Two agent websites for the Open Agentic Web Challenge (Worldwide Agentic Web MVP Profile 0.3):

| Site | Network | Front agent | Source | Published in |
| --- | --- | --- | --- | --- |
| Lastseen (the home) | `lastseen` | `lastseen_desk` | `networks/lastseen.hocon` | `public/` (copied to `dist/` by `vite build`) |
| Quillbrook Market (an invented shop) | `quillbrook_market` | `aisle_desk` | `peer-store/quillbrook_market.hocon` | `peer-store/site/` |

## Build

```shell
git clone https://github.com/cognizant-ai-labs/agentic-web .work/agents/agentic-web   # once; any folder, see --skill
node networks/build.mjs                       # with the public shop, https://quillbrook-market.onrender.com/
node networks/build.mjs --shop http://localhost:8792/   # to try both sites on this computer; do not commit this build
node networks/build.mjs --shop https://example.org/quillbrook/   # before hosting: the shop's real folder
npm run build                                 # the page, with agent/actions.js
```

`build.mjs` fills the shop's address into the network and the manifest, takes `sample_queries` and
`actions.agentTools` from the HOCON so they cannot drift apart, copies `public/runtime/` into the shop, and runs the
challenge's own `build_network.mjs`, which writes `<network>.network.json`, `agent-mcp.json`, `.well-known/` and
`bridge/action-bridge.html`. Do not edit those by hand.

`public/runtime/` is the challenge's reference runtime (`skills/agentify-website/runtime/`, Apache-2.0, licence in
`runtime/LICENSE.txt`), copied unchanged. To update it, delete the folder and copy it again.

## Who does what

- `lastseen_desk`: talks to the visitor in their language; owns no facts.
- `finder`: where a thing was last seen, the list of things, the map.
- `guide`: opens and closes the on-screen guide.
- `witness`: the signed record of sightings; writes a new one after the visitor confirms in the browser.
- `keeper`: what this member may see and do; what stays private.
- `errands`: asks the shop's assistant. It has no house tools, so it has nothing about the house to give away.

The actions are in `src/agent/actions.ts`. They reach the house only through `HouseTools`
(`src/agent/house-tools.ts`), which the app builds for the signed-in member; rights are applied behind it.
`src/agent/facts.ts` is the only place that decides which fields a model may read.

## Try the two sites together on one machine

```shell
SKILL=.work/agents/agentic-web/skills/agentify-website
node $SKILL/scripts/serve_site.mjs dist --port 8791 --open-as 127.0.0.1
node $SKILL/scripts/serve_site.mjs peer-store/site --port 8792 --open-as localhost
```

Two host names, because the runtime keeps the visitor's key in a cookie that one host name would share.
`packages/agentic-pair-check` does this and runs the challenge's checks on both.

## Linked site

- The home's `errands` agent may call `https://quillbrook-market.onrender.com/quillbrook_market`.
- Before any contact the chat shows a card with the shop's name, its host and the first 140 characters of the
  request. "Always allow" skips the card for that host until the page is reloaded.
- A request holds the product only. The agent is told never to put people, rooms or things of the house in it; the
  runtime does not filter the text, so the visitor checks it on the card. No private context goes with it (tested).
- The shop's network runs in the visitor's browser on the visitor's key, with only the reads its bridge shares.
  The shop's host sees that a browser fetched its public files, and from which site; nothing else.
- The other way round, any site may run the `lastseen` network. It then gets only reads about the demo house
  (`public/bridge/bridge-actions.js`), never a home: the bridge code cannot open a home's store.
