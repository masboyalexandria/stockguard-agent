import { test } from "node:test";
import assert from "node:assert/strict";

import { parseIntent } from "../src/intent.js";
import { runAgent, runAgentFromText } from "../src/agent.js";

const BOOK = { NVDAc: 10, SPYc: 5 }; // $4,800 at tick 0

test("parser reads percent-before, aliases, and keep-at-weight", () => {
  const { targetWeights } = parseIntent(
    "Put 30% in NVDA and 25% in Apple, keep SPY at 20%",
  );
  assert.deepEqual(targetWeights, { NVDAc: 0.3, AAPLc: 0.25, SPYc: 0.2 });
});

test("parser reads percent-after, colon, decimal, and Indonesian persen", () => {
  assert.equal(parseIntent("NVDA 30%").targetWeights.NVDAc, 0.3);
  assert.equal(parseIntent("MSFT: 20%").targetWeights.MSFTc, 0.2);
  assert.equal(parseIntent("NVDA: 0.3").targetWeights.NVDAc, 0.3);
  assert.equal(parseIntent("tesla 10 persen").targetWeights.TSLAc, 0.1);
  assert.equal(parseIntent("20 percent into the S&P 500").targetWeights.SPYc, 0.2);
});

test("parser reads all-in in English and Indonesian", () => {
  assert.equal(parseIntent("go all in on NVDA").targetWeights.NVDAc, 1);
  assert.equal(parseIntent("semua ke Tesla").targetWeights.TSLAc, 1);
});

test("parser keeps 'keep' as null for the agent to resolve", () => {
  const { targetWeights } = parseIntent("keep SPY, put 30% in NVDA");
  assert.equal(targetWeights.SPYc, null);
  assert.equal(targetWeights.NVDAc, 0.3);
});

test("parser splits equally when asked", () => {
  const { targetWeights, warnings } = parseIntent(
    "equal weight NVDA, AAPL and SPY",
  );
  assert.deepEqual(targetWeights, { NVDAc: 0.3333, AAPLc: 0.3333, SPYc: 0.3333 });
  assert.ok(warnings.some((w) => w.includes("equal split")));
});

test("parser warns on unweighted mentions and duplicates, last wins", () => {
  const a = parseIntent("NVDA is great, put 20% in SPY");
  assert.deepEqual(a.targetWeights, { SPYc: 0.2 });
  assert.ok(a.warnings.some((w) => w.includes("NVDAc") && w.includes("left out")));

  const b = parseIntent("NVDA 30%, actually make NVDA 20%");
  assert.equal(b.targetWeights.NVDAc, 0.2);
  assert.ok(b.warnings.some((w) => w.includes("more than once")));
});

test("parser refuses text with no usable intent instead of guessing", () => {
  assert.throws(() => parseIntent("buy some DOGE"), /no supported symbol/);
  assert.throws(() => parseIntent("I like NVDA a lot"), /no usable weights/);
  assert.throws(() => parseIntent(""), /non-empty/);
});

test("parser passes over-100% through; the guardrail refuses it", () => {
  assert.equal(parseIntent("NVDA 150%").targetWeights.NVDAc, 1.5);
  const { verdict } = runAgentFromText({
    positions: BOOK,
    text: "NVDA 150%",
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(verdict.accepted, false);
});

test("natural-language compliant request is accepted end to end", () => {
  const { plan, verdict, audit, intent } = runAgentFromText({
    positions: BOOK,
    text: "Put 30% in NVDA and 25% in Apple, keep SPY at 20%",
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(verdict.accepted, true, JSON.stringify(verdict.violations));
  assert.equal(plan.deltas.AAPLc.action, "INCREASE");
  assert.equal(intent.text, "Put 30% in NVDA and 25% in Apple, keep SPY at 20%");
  // The exact request is inside the audit record (covered by recordHash).
  assert.equal(audit.intent.text, intent.text);
  assert.deepEqual(audit.intent.warnings, []);
});

test("natural-language 'all in' is refused by the caps, not by the parser", () => {
  const { verdict } = runAgentFromText({
    positions: BOOK,
    text: "go all in on NVDA",
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.violations.some((v) => v.code === "SINGLE_NAME_CAP"));
});

test("'keep' resolves to the current weight; unheld keep warns and is 0", () => {
  const book = { NVDAc: 40, SPYc: 5 }; // SPYc = 3000/10200 = 29.41%
  const kept = runAgentFromText({
    positions: book,
    text: "keep SPY, put 30% in NVDA",
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(kept.plan.targetWeights.SPYc, 0.2941);
  assert.equal(kept.verdict.accepted, true, JSON.stringify(kept.verdict.violations));

  const unheld = runAgentFromText({
    positions: BOOK,
    text: "keep Tesla, put 30% in NVDA",
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(unheld.plan.targetWeights.TSLAc, 0);
  assert.ok(unheld.intent.warnings.some((w) => w.includes("not currently held")));
});

test("intent is provenance: same weights, different words, different record hash", () => {
  const direct = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.3 },
    jurisdiction: "ID",
    tick: 0,
  });
  const spoken = runAgentFromText({
    positions: BOOK,
    text: "NVDA 30%",
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(direct.audit.planHash, spoken.audit.planHash); // same plan
  assert.notEqual(direct.audit.recordHash, spoken.audit.recordHash); // words recorded
  assert.equal(direct.audit.intent, null);
});

test("risk memo states concentration, cash buffer USD, and biggest move", () => {
  const { plan } = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.3, AAPLc: 0.25, SPYc: 0.2 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(plan.risk.topName, "NVDAc");
  assert.equal(plan.risk.topWeight, 0.3);
  assert.equal(plan.risk.topTwoWeight, 0.55);
  assert.equal(plan.risk.hhi, 0.3422); // sleeve-normalized: .4/.333/.267 squared, summed
  assert.equal(plan.risk.effectiveNames, 2.92);
  assert.equal(plan.risk.concentration, "moderate");
  assert.equal(plan.risk.cashBufferUsd, 1200); // 25% of $4,800
  assert.equal(plan.risk.cashBufferWeight, 0.25);
  assert.equal(plan.risk.largestChange.symbol, "SPYc");
  assert.equal(plan.risk.largestChange.deltaUsd, -2040); // $3,000 -> $960
  assert.equal(plan.risk.changedCount, 3);
  assert.match(plan.memo, /cash buffer \$1200\.00 \(25\.0%\)/);
  assert.match(plan.memo, /Biggest move: SPYc 62\.5% -> 20\.0%/);
  assert.match(plan.memo, /does not execute trades/);
});

test("risk memo calls a single-name plan concentrated and a hold plan static", () => {
  const tight = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.35, SPYc: 0.35 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(tight.plan.risk.hhi, 0.5);
  assert.equal(tight.plan.risk.effectiveNames, 2);
  assert.equal(tight.plan.risk.concentration, "concentrated");

  const single = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.35 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(single.plan.risk.hhi, 1);
  assert.equal(single.plan.risk.effectiveNames, 1);
  assert.equal(single.plan.risk.concentration, "concentrated");

  const hold = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.375, SPYc: 0.625 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(hold.plan.risk.changedCount, 0);
  assert.match(hold.plan.memo, /holds the current book/);
});
