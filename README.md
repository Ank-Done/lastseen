# Lastseen

**Lastseen remembers where the things at home were last seen, shows the way to them, and says who reported them last.**

At home things get moved. Whoever you ask names a place, it is wrong, and the afternoon is gone. Lastseen answers
from a record instead of from memory: the place, how exact it is, how old it is, and who reported it. When it does
not know, it says so.

It is a static web site. There is no server of ours, no account, and nothing to install.

## Try it

Open https://ank-done.github.io/lastseen/ and ask "Where are the keys?" in the demo house. The house, its family and their week are invented.
Everything works without an AI key, except a free conversation with the assistant; "Walk through without a key" on
the assistant screen shows, step by step, what the agents would call and what comes back.

## How it works

1. **Marks.** You print marks (QR codes of a known size), stick two or more in each room, and walk through with the
   phone. From the pictures the app works out where every mark hangs. The marks give scale and position.
2. **Labels.** Each thing gets a small printed label.
3. **Seen it.** Somebody takes one picture of what they just put down. The app finds the camera's place from a wall
   mark in the picture and the thing's place from its label. Nobody has to describe a place in words.
4. **Ask and find.** The answer names the place with its doubt in centimetres. The phone then leads you there with a
   plan, or with the spot drawn over the camera picture.
5. **Trail.** Every report is kept with who, when and how it was measured. It is a record, not a verdict.
6. **Circle.** You invite family and friends with a code. A guest sees only the rooms and things you tick, until the
   day you choose.

The same question exists in a shop. `peer-store/` is a second, separate site: an invented supermarket whose own
agents say where a product stands. The assistant of the house can ask it, after your consent.

## The agents

Lastseen follows the [agentic web specification](https://github.com/cognizant-ai-labs/agentic-web): an
`agent-manifest.json`, a resolved agent network, and the official runtime, unchanged, in the browser. You choose the
model and bring your own key; the key stays in your browser. The agents answer only from the results of their tools.
What a person may not see is removed in code before a tool result is built, not by a prompt.

- `networks/` the source of the agent network and of the manifest
- `src/agent/` the tools and what they may say
- `packages/agentic-pair-check/` a small check, for anybody, that two agentic sites can work together

## Privacy

Rooms, pictures and reports are kept in the browser's storage on your device. What you share travels encrypted from
browser to browser. No faces are recognised: "who" is the member signed in on the phone. The privacy screen of the
app says what each part learns, also the public relays that help two browsers to find each other.

## What is measured, and what is not

- The figures for accuracy come from tests with rendered pictures. `docs/real-photo-test.md` is the test with a real
  phone, for you to repeat.
- "Show in 3D" and imported scans are pictures to look at. Places are measured with the marks.
- A report shows where a thing was, not where it is. Old reports say that they are old.

## Build

Node 22 or newer.

```
npm ci
npm test
npm run dev
npm run build
```

`npm run build` writes a static site to `dist/`. It works in a subfolder too, for example on GitHub Pages.

After a change in `networks/` or `peer-store/`, build the agent files again. This needs a clone of the
specification's repository:

```
node networks/build.mjs --skill <agentic-web>/skills/agentify-website --shop https://<address of the shop>/
```

## Licence

Apache-2.0, see `LICENSE`. Parts by others and their licences: `THIRD_PARTY_NOTICES.md`.
