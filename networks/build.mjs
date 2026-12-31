// Builds the published agent files of both sites from their sources:
//   networks/lastseen.hocon + networks/agent-manifest.template.json      -> public/
//   peer-store/quillbrook_market.hocon + peer-store/agent-manifest.template.json -> peer-store/site/
// and copies the unchanged runtime into the shop's site, which lives on another origin.
//
//   node networks/build.mjs [--shop <shop site URL>] [--check] [--skill <agentify-website folder>]
//
// --shop is the address the shop is served from. Default: the public shop. To try both sites on this computer pass
// --shop http://localhost:8792/ and open the home as http://127.0.0.1:8791/ (another host name, so the runtime's key
// cookie is not shared between the two). Build again without --shop before you commit.
// The real build and checks are the challenge's own script, skills/agentify-website/scripts/build_network.mjs.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const check = args.includes("--check");
const skill = path.resolve(root, option("--skill", process.env.AGENTIFY_SKILL_DIR || ".work/agents/agentic-web/skills/agentify-website"));
const builder = path.join(skill, "scripts", "build_network.mjs");
if (!existsSync(builder)) {
  console.error(`Cannot find ${builder}.\nClone github.com/cognizant-ai-labs/agentic-web and pass --skill <clone>/skills/agentify-website.`);
  process.exit(2);
}

const shopBase = new URL(option("--shop", "https://quillbrook-market.onrender.com/"));
if (!shopBase.pathname.endsWith("/")) shopBase.pathname += "/";
const shopNetwork = new URL("quillbrook_market", shopBase).href;
// The runtime names a partner tool after the whole path of its URL.
const shopTool = new URL(shopNetwork).pathname.split("/").filter(Boolean).join("_").replace(/[^A-Za-z0-9_]/g, "_");
const fill = (text) => text
  .replaceAll("@@SHOP_NETWORK_URL@@", shopNetwork)
  .replaceAll("@@SHOP_ORIGIN@@", shopBase.origin)
  .replaceAll("@@SHOP_PAGE@@", shopBase.href)
  .replaceAll("@@SHOP_TOOL@@", shopTool);

/** The lists that must be the same in the network and in the manifest come from one place each. */
function manifestFor(template, hocon, agentTools) {
  const manifest = JSON.parse(fill(readFileSync(template, "utf8")));
  const queries = /"sample_queries":\s*\[([^\]]*)\]/.exec(hocon);
  manifest.networks[0].sample_queries = JSON.parse(`[${queries[1]}]`);
  manifest.actions.agentTools = agentTools;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
const websiteTools = (hocon) => [...new Set([...hocon.matchAll(/"website_([A-Za-z0-9_]+)"/g)].map((m) => m[1]))];

function write(file, text) {
  if (check) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
      console.error(`${path.relative(root, file)} is out of date. Run node networks/build.mjs`);
      process.exitCode = 1;
    }
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function build(name, sourceHocon, template, site) {
  const hocon = fill(readFileSync(sourceHocon, "utf8"));
  write(path.join(site, `${name}.hocon`), hocon);
  write(path.join(site, "agent-manifest.json"), manifestFor(template, hocon, websiteTools(hocon)));
  const run = spawnSync(process.execPath, [
    builder, path.join(site, `${name}.hocon`), "--manifest", path.join(site, "agent-manifest.json"),
    "--runtime", path.join(site, "runtime"), ...(check ? ["--check"] : []),
  ], { stdio: "inherit" });
  if (run.status !== 0) process.exitCode = 1;
}

const home = path.join(root, "public");
const shop = path.join(root, "peer-store", "site");
if (!check) cpSync(path.join(home, "runtime"), path.join(shop, "runtime"), { recursive: true });
console.log(`\n== lastseen (partner: ${shopNetwork}, tool ${shopTool})`);
build("lastseen", path.join(root, "networks", "lastseen.hocon"), path.join(root, "networks", "agent-manifest.template.json"), home);
console.log("\n== quillbrook_market");
build("quillbrook_market", path.join(root, "peer-store", "quillbrook_market.hocon"), path.join(root, "peer-store", "agent-manifest.template.json"), shop);
