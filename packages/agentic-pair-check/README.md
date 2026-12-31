# agentic-pair-check

A site that calls another agent site has to be checked as a pair: two origins, consent in between, CORS both
ways. Doing that by hand means two servers under two host names and six commands. This is one command.

```shell
node pair-check.mjs --repo ../agentic-web --a ./my-site --b ./partner-site --out ./report
```

It serves A at `http://127.0.0.1:8791/` and B at `http://localhost:8792/` with the challenge's own
`serve_site.mjs`, then for each site runs

- `conformance/check_site.mjs` (files and page, with the scripted model; add `--real` for the one real request),
- `scripts/check_partner.mjs` as any site would call it, and as the other site of the pair calls it,

stops the two servers, and writes `report.md`, every tool's full output, and a request log per site (who fetched
what, from which Origin, with which cookie names; never a key).

Notes

- It adds no check of its own. A pass here is the challenge's pass.
- Unless you give `--real`, variables whose names hold KEY, TOKEN or SECRET are not passed to the checks.
- On Windows the challenge's check does not look for a browser; this tool passes Chrome or Edge to it if it finds
  one, or use `--chrome <path>`. `--files-only` needs no browser.
- The partner URLs in each site's network must already name the other site's local address.

Needs Node 22 or newer. No packages. Apache-2.0.
