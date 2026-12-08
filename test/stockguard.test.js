import { test } from "node:test";
import assert from "node:assert/strict";

import { getPrices, priceAt, FEED_SOURCE } from "../src/feed.js";
import { valuePositions, buildPlan } from "../src/planner.js";
import { evaluatePlan, DEFAULT_CAPS } from "../src/guardrails.js";
import { canonicalJson, buildAuditRecord } from "../src/audit.js";
import { runAgent } from "../src/agent.js";

const BOOK = { NVDAc: 10, SPYc: 5 };

test("feed is labeled mock and deterministic", () => {
  const a = getPrices({ tick: 12, seed: 42 });
  const b = getPrices({ tick: 12, seed: 42 });
  assert.equal(a.source, FEED_SOURCE);
  assert.equal(a.source, "MOCK_TESTNET_FEED");
  assert.deepEqual(a.prices, b.prices);
  assert.equal(priceAt("NVDAc", 0), 180.0); // tick 0 = seed price
  assert.notEqual(priceAt("NVDAc", 12), priceAt("NVDAc", 13));
});

test("feed rejects unsupported symbols and bad ticks", () => {
  assert.throws(() => priceAt("DOGEc", 0), /unsupported symbol/);
  assert.throws(() => priceAt("NVDAc", -1), /non-negative integer/);
});

test("valuation math: 10 NVDAc + 5 SPYc at seed prices", () => {
  const { totalUsd, weights, values } = valuePositions(BOOK, {
    NVDAc: 180, AAPLc: 250, MSFTc: 500, TSLAc: 320, SPYc: 600,
  });
  assert.equal(values.NVDAc, 1800);
  assert.equal(values.SPYc, 3000);
  assert.equal(totalUsd, 4800);
  assert.equal(weights.NVDAc, 0.375);
  assert.equal(weights.SPYc, 0.625);
});

test("compliant plan is accepted and deltas point the right way", () => {
  const { plan, verdict } = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.3, AAPLc: 0.25, SPYc: 0.2 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(verdict.accepted, true, JSON.stringify(verdict.violations));
  assert.equal(plan.deltas.AAPLc.action, "INCREASE"); // new position
  assert.equal(plan.deltas.SPYc.action, "REDUCE"); // 62.5% -> 20%
  assert.equal(plan.deltas.SPYc.targetUsd, 960); // 20% of $4,800
  assert.match(plan.memo, /does not execute trades/);
});

test("90% single-name plan is refused with both cap codes", () => {
  const { verdict } = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.9 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(verdict.accepted, false);
  const codes = verdict.violations.map((v) => v.code);
  assert.ok(codes.includes("SINGLE_NAME_CAP"), codes.join(","));
  assert.ok(codes.includes("EQUITY_CAP"), codes.join(","));
});

test("US jurisdiction is refused outright", () => {
  const { verdict } = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.3 },
    jurisdiction: "US",
    tick: 0,
  });
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.violations.some((v) => v.code === "US_JURISDICTION"));
});

test("non-allowlisted symbol and tiny portfolio are refused", () => {
  const plan = {
    portfolioUsd: 50,
    currentWeights: {},
    targetWeights: { DOGEc: 0.1 },
    jurisdiction: "ID",
  };
  const { accepted, violations } = evaluatePlan(plan);
  assert.equal(accepted, false);
  const codes = violations.map((v) => v.code);
  assert.ok(codes.includes("NOT_ALLOWLISTED"));
  assert.ok(codes.includes("PORTFOLIO_TOO_SMALL"));
});

test("turnover cap catches a full-book flip", () => {
  const plan = {
    portfolioUsd: 10_000,
    currentWeights: { SPYc: 0.8 },
    targetWeights: { NVDAc: 0.35, AAPLc: 0.35 },
    jurisdiction: "ID",
  };
  const { accepted, violations } = evaluatePlan(plan);
  assert.equal(accepted, false);
  assert.ok(violations.some((v) => v.code === "TURNOVER_CAP"));
});

test("caps are configurable but default to the documented values", () => {
  assert.equal(DEFAULT_CAPS.maxSingleNameWeight, 0.35);
  assert.equal(DEFAULT_CAPS.maxEquityWeight, 0.8);
  assert.equal(DEFAULT_CAPS.maxTurnoverWeight, 0.5);
});

test("audit record is deterministic and changes with the plan", () => {
  const args = {
    positions: BOOK,
    targetWeights: { NVDAc: 0.3, SPYc: 0.2 },
    jurisdiction: "ID",
    tick: 3,
  };
  const r1 = runAgent(args);
  const r2 = runAgent(args);
  assert.equal(r1.audit.recordHash, r2.audit.recordHash);
  assert.match(r1.audit.recordHash, /^[0-9a-f]{64}$/);

  const r3 = runAgent({ ...args, targetWeights: { NVDAc: 0.31, SPYc: 0.2 } });
  assert.notEqual(r3.audit.planHash, r1.audit.planHash);

  // Rebuilding from the same parts reproduces the same record.
  const rebuilt = buildAuditRecord({ feed: r1.feed, plan: r1.plan, verdict: r1.verdict });
  assert.equal(rebuilt.recordHash, r1.audit.recordHash);
});

test("refusals are audited too (accepted=false in the record)", () => {
  const { audit } = runAgent({
    positions: BOOK,
    targetWeights: { NVDAc: 0.9 },
    jurisdiction: "ID",
    tick: 0,
  });
  assert.equal(audit.accepted, false);
  assert.ok(audit.violations.length >= 2);
});

test("canonicalJson sorts keys recursively", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 4, c: 3 } }), '{"a":{"c":3,"d":4},"b":1}');
});

test("buildPlan handles an empty book without dividing by zero", () => {
  const plan = buildPlan({
    positions: {},
    prices: { NVDAc: 180, AAPLc: 250, MSFTc: 500, TSLAc: 320, SPYc: 600 },
    targetWeights: { NVDAc: 0.3 },
    jurisdiction: "ID",
  });
  assert.equal(plan.portfolioUsd, 0);
  assert.equal(plan.deltas.NVDAc.deltaUsd, 0);
});
