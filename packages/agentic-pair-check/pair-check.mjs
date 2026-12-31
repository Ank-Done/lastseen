#!/usr/bin/env node
// agentic-pair-check: serve two agent websites on one machine under two host names and run the
// Open Agentic Web Challenge's own checks on the pair, in one command, with one report.
//
//   node pair-check.mjs --repo <clone of cognizant-ai-labs/agentic-web> --a <site folder> --b <site folder>
//        [--port-a 8791] [--port-b 8792] [--out <report folder>] [--chrome <path>] [--files-only] [--real] [--page-a <file>] [--page-b <file>]
//
// For each site it runs conformance/check_site.mjs (files and page, scripted model unless --real), and
// scripts/check_partner.mjs three ways: as any site would call it, and as the other site of the pair calls it.
// Site A is opened as http://127.0.0.1:<port-a>/ and site B as http://localhost:<port-b>/: two host names,
// so the runtime's key cookie is not shared (see linking.md, "Two linked sites").
// It needs Node 22 or newer and no packages. It starts only its two servers and stops them by process id.
// Apache-2.0.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const at = argv.indexOf(name);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith("--") ? argv[at + 1] : fallback;
};
const flag = (name) => argv.includes(name);

const repo = option("--repo", process.env.AGENTIC_WEB_REPO || "");
const sites = [
  { id: "A", folder: option("--a", ""), host: "127.0.0.1", port: Number(option("--port-a", "8791")) },
  { id: "B", folder: option("--b", ""), host: "localhost", port: Number(option("--port-b", "8792")) },
];
if (!repo || !sites[0].folder || !sites[1].folder || flag("--help")) {
  console.error("Usage: node pair-check.mjs --repo <agentic-web clone> --a <site folder> --b <site folder> [--port-a 8791] [--port-b 8792] [--out <folder>] [--chrome <path>] [--files-only] [--real]");
  process.exit(2);
}
const tool = {
  serve: path.join(repo, "skills/agentify-website/scripts/serve_site.mjs"),
  partner: path.join(repo, "skills/agentify-website/scripts/check_partner.mjs"),
  site: path.join(repo, "conformance/check_site.mjs"),
};
for (const file of Object.values(tool)) {
  if (!existsSync(file)) { console.error(`Not found: ${file}`); process.exit(2); }
}
const out = path.resolve(option("--out", "pair-check-report"));
mkdirSync(out, { recursive: true });

/** The usual places of a Chromium browser, for systems where the check does not look (Windows is untested there). */
function findBrowser() {
  const given = option("--chrome", process.env.CHROME || "");
  if (given) return given;
  const places = process.platform === "win32"
    ? ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].flatMap((p) =>
        [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).map((base) => path.join(base, p)))
    : [];
  return places.find((p) => existsSync(p)) || "";
}

/** Run one tool to its end and keep what it printed. Keys in the environment are not passed on unless --real. */
function run(label, file, args) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (!flag("--real")) for (const name of Object.keys(env)) if (/KEY|TOKEN|SECRET/i.test(name)) delete env[name];
    const child = spawn(process.execPath, [file, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.stderr.on("data", (chunk) => { text += chunk; });
    child.on("close", (code) => {
      const name = `${label.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.txt`;
      writeFileSync(path.join(out, name), text);
      resolve({ label, code, file: name, last: text.trim().split(/\r?\n/).filter(Boolean).pop() || "" });
    });
  });
}

async function waitFor(url) {
  for (let i = 0; i < 50; i += 1) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

const servers = [];
const results = [];
try {
  for (const site of sites) {
    const manifest = JSON.parse(readFileSync(path.join(site.folder, "agent-manifest.json"), "utf8"));
    site.network = manifest.networks[0].name;
    site.origin = `http://${site.host}:${site.port}`;
    site.url = `${site.origin}/`;
    site.networkUrl = `${site.origin}/${site.network}`;
    const log = path.join(out, `requests-${site.id.toLowerCase()}.jsonl`);
    writeFileSync(log, "");
    const child = spawn(process.execPath, [tool.serve, site.folder, "--port", String(site.port), "--open-as", site.host, "--log", log], { stdio: "ignore" });
    servers.push(child);
    if (!(await waitFor(`http://127.0.0.1:${site.port}/agent-manifest.json`))) throw new Error(`Site ${site.id} did not come up on port ${site.port}. Is the port taken?`);
    console.log(`Site ${site.id}: ${site.networkUrl}  (${site.folder})`);
  }
  const browser = flag("--files-only") ? "" : findBrowser();
  for (const site of sites) {
    const other = sites.find((s) => s !== site);
    const pageArgs = flag("--files-only") ? ["--files-only"] : ["--local-site", ...(flag("--real") ? [] : ["--scripted-only"]), ...(browser ? ["--chrome", browser] : [])];
    // --page-a / --page-b: check another page of the site than its root, such as assistant.html.
    const page = option(`--page-${site.id.toLowerCase()}`, "");
    results.push(await run(`${site.id} conformance`, tool.site, [site.url + page, ...pageArgs]));
    results.push(await run(`${site.id} called by any site`, tool.partner, [site.networkUrl]));
    results.push(await run(`${site.id} called by ${other.id}`, tool.partner, [site.networkUrl, "--origin", other.origin]));
  }
} catch (error) {
  results.push({ label: "pair-check itself", code: 2, file: "", last: String(error.message || error) });
} finally {
  for (const child of servers) child.kill();
}

const lines = [
  "# Pair check", "",
  ...sites.map((s) => `- Site ${s.id}: \`${s.networkUrl || s.folder}\``),
  `- Model: ${flag("--files-only") ? "none (files only)" : flag("--real") ? "scripted, plus one real request if a key is set" : "scripted only; no key is passed to the checks"}`, "",
  "| Check | Exit code | Last line | Full output |", "| --- | --- | --- | --- |",
  ...results.map((r) => `| ${r.label} | ${r.code} | ${r.last.replace(/\|/g, "/")} | ${r.file ? `\`${r.file}\`` : ""} |`), "",
  "Exit code 0 passes. The request logs (`requests-a.jsonl`, `requests-b.jsonl`) list every request each site received, with its Origin and cookie names, never a key.", "",
];
writeFileSync(path.join(out, "report.md"), lines.join("\n"));
console.log(lines.join("\n"));
console.log(`Report: ${path.join(out, "report.md")}`);
process.exitCode = results.every((r) => r.code === 0) ? 0 : 1;
