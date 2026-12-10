#!/usr/bin/env node
// Build docs/index.html (GitHub Pages demo) from live agent output +
// deployments/anchors.json. Regenerate after any new anchoring:
//   node scripts/build-demo-page.mjs

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentFromText } from "../src/agent.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const anchors = JSON.parse(readFileSync(join(root, "deployments", "anchors.json"), "utf8"));
const EXPLORER = "https://sepolia.basescan.org";
const REPO = "https://github.com/masboyalexandria/stockguard-agent";

const book = { NVDAc: 10, SPYc: 5 };
const scenarios = [
  {
    key: "natural-language-accepted",
    title: "Decision 1 — plain words, accepted",
    text: "Put 30% in NVDA and 25% in Apple, keep SPY at 20%",
  },
  {
    key: "natural-language-refused",
    title: "Decision 2 — plain words, refused",
    text: "go all in on NVDA",
  },
];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (w) => (w * 100).toFixed(1) + "%";
const usd = (n) => "$" + n.toFixed(2);

function scenarioHtml(s) {
  const r = runAgentFromText({ positions: book, text: s.text, jurisdiction: "ID", tick: 12 });
  const anchor = anchors.anchors.find((a) => a.scenario === s.key);
  if (!anchor) throw new Error(`no anchor for ${s.key}`);
  if (anchor.recordHash !== r.audit.recordHash) throw new Error(`recordHash drift for ${s.key}`);

  const rows = Object.entries(r.plan.deltas)
    .filter(([, d]) => !(d.action === "HOLD" && d.currentUsd === 0))
    .map(
      ([sym, d]) =>
        `<tr><td>${sym}</td><td>${pct(d.currentWeight)}</td><td>${pct(d.targetWeight)}</td><td>${d.action} ${usd(Math.abs(d.deltaUsd))}</td></tr>`,
    )
    .join("\n");

  const verdict = r.verdict.accepted
    ? `<p class="verdict ok">ACCEPTED — inside every cap. Plan only; no trade is placed.</p>`
    : `<p class="verdict no">REFUSED by guardrails:</p><ul>${r.verdict.violations
        .map((v) => `<li><code>[${v.code}]</code> ${esc(v.detail)}</li>`)
        .join("")}</ul>`;

  return `<section class="card">
<h2>${s.title}</h2>
<p class="request">Request: <q>${esc(s.text)}</q></p>
<p>Parsed: ${Object.entries(r.plan.targetWeights).map(([sym, w]) => `${sym} ${pct(w)}`).join(" · ")}</p>
<table><thead><tr><th>Symbol</th><th>Now</th><th>Target</th><th>Move</th></tr></thead><tbody>
${rows}
</tbody></table>
<p class="memo">${esc(r.plan.memo)}</p>
${verdict}
<p class="proof">On-chain proof (Base Sepolia):
<a href="${EXPLORER}/tx/${anchor.tx}">anchor tx ${anchor.tx}</a> ·
recordHash <code>${anchor.recordHash}</code> ·
planHash <code>${anchor.planHash}</code></p>
</section>`;
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StockGuard Agent — demo (Base Sepolia testnet)</title>
<style>
body{font-family:system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#111}
.card{border:1px solid #ccc;border-radius:10px;padding:1rem 1.25rem;margin:1.25rem 0}
.verdict.ok{color:#0a6b2d;font-weight:700}.verdict.no{color:#b00020;font-weight:700}
table{border-collapse:collapse;margin:.5rem 0}td,th{border:1px solid #ddd;padding:.3rem .6rem;text-align:left}
code{word-break:break-all;font-size:.85em}.proof{font-size:.9em}.memo{background:#f6f6f6;padding:.6rem .8rem;border-radius:6px}
.hero{border:2px solid #111;border-radius:10px;padding:1rem 1.25rem}
</style>
</head>
<body>
<div class="hero">
<h1>StockGuard Agent</h1>
<p><strong>An agent that plans tokenized-stock allocations inside hard risk caps — and refuses plans that break them. It plans and refuses; it never trades for you.</strong></p>
<p>Built for Base Stocks Maxxing Season, Agentic Stock Finance track. Runs on Base Sepolia testnet. No trade execution, no custody, no US users.</p>
<p>Proof on this page: two real agent decisions (one accepted, one refused), each anchored on Base Sepolia.
Contract: <a href="${EXPLORER}/address/${anchors.contract}">${anchors.contract}</a> ·
Deploy tx: <a href="${EXPLORER}/tx/${anchors.deployTx}">${anchors.deployTx}</a> ·
<a href="${REPO}">Source code</a></p>
</div>

<p>Demo book: 10 NVDAc + 5 SPYc. Feed: MOCK_TESTNET_FEED (deterministic simulated testnet prices — not live market prices), tick 12. Caps: single name ≤35%, total stock exposure ≤80%, one-way turnover ≤50% per plan, allowlist only, US-jurisdiction requests refused.</p>

${scenarios.map(scenarioHtml).join("\n")}

<h2>How to reproduce</h2>
<pre>git clone ${REPO}.git
cd stockguard-agent
npm test            # 27 tests, zero dependencies
node scripts/demo.mjs</pre>
<p>Every recordHash above is recomputed from the feed seed + inputs by <code>scripts/demo.mjs</code>; the anchored hashes in <code>deployments/anchors.json</code> match the on-chain <code>PlanAudit</code> records (read back and verified at anchor time).</p>
<p>Not financial advice. Testnet only.</p>
</body>
</html>
`;

mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "docs", "index.html"), html);
console.log("wrote docs/index.html");
