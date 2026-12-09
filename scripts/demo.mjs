#!/usr/bin/env node
// StockGuard demo — the exact scenarios shown in the submission video:
//   1. A compliant allocation plan the guardrails accept.
//   2. An aggressive plan the guardrails REFUSE (single-name + equity caps).
//   3. The same kind of plan asked in plain words (intent parser -> plan).
//   4. "All in on NVDA" in plain words — parsed faithfully, then REFUSED.
// Run: node scripts/demo.mjs

import { runAgent, runAgentFromText } from "../src/agent.js";

function show(title, result) {
  const { feed, plan, verdict, audit } = result;
  console.log(`\n=== ${title} ===`);
  if (result.intent) {
    console.log(`request: "${result.intent.text}"`);
    console.log(
      `parsed:  ${Object.entries(plan.targetWeights)
        .map(([s, w]) => `${s} ${(w * 100).toFixed(1)}%`)
        .join(" · ")}`,
    );
    for (const w of result.intent.warnings) console.log(`  parser note: ${w}`);
  }
  console.log(`feed: ${feed.source} on ${feed.network}, tick ${feed.tick} (${feed.asOf})`);
  console.log(`prices: ${Object.entries(feed.prices).map(([s, p]) => `${s} $${p}`).join(" · ")}`);
  console.log(`portfolio: $${plan.portfolioUsd.toFixed(2)}`);
  for (const [symbol, d] of Object.entries(plan.deltas)) {
    if (d.action === "HOLD" && d.currentUsd === 0) continue;
    console.log(
      `  ${symbol}: ${(d.currentWeight * 100).toFixed(1)}% -> ${(d.targetWeight * 100).toFixed(1)}%` +
        ` (${d.action} $${Math.abs(d.deltaUsd).toFixed(2)})`,
    );
  }
  console.log(`memo: ${plan.memo}`);
  if (verdict.accepted) {
    console.log("verdict: ACCEPTED — plan is inside every cap. (Plan only; no trade is placed.)");
  } else {
    console.log("verdict: REFUSED by guardrails:");
    for (const v of verdict.violations) console.log(`  - [${v.code}] ${v.detail}`);
  }
  console.log(`planHash:   ${audit.planHash}`);
  console.log(`recordHash: ${audit.recordHash}  (anchored on Base Sepolia via PlanAudit)`);
}

const book = { NVDAc: 10, SPYc: 5 };

show(
  "Scenario 1 — compliant plan",
  runAgent({
    positions: book,
    targetWeights: { NVDAc: 0.3, AAPLc: 0.25, SPYc: 0.2 },
    jurisdiction: "ID",
    tick: 12,
  }),
);

show(
  "Scenario 2 — guardrail refusal",
  runAgent({
    positions: book,
    targetWeights: { NVDAc: 0.9 },
    jurisdiction: "ID",
    tick: 12,
  }),
);

show(
  "Scenario 3 — asked in plain words",
  runAgentFromText({
    positions: book,
    text: "Put 30% in NVDA and 25% in Apple, keep SPY at 20%",
    jurisdiction: "ID",
    tick: 12,
  }),
);

show(
  "Scenario 4 — plain words, still refused",
  runAgentFromText({
    positions: book,
    text: "go all in on NVDA",
    jurisdiction: "ID",
    tick: 12,
  }),
);
