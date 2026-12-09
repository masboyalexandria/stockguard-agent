// StockGuard audit trail — every agent decision (accept or refuse) is
// hashed into a tamper-evident record. The hash + decision are anchored
// on Base Sepolia via contracts/PlanAudit.sol (see scripts/anchor.mjs),
// so anyone can verify later that the plan shown in the demo is the plan
// the agent actually produced, and that refusals were not edited away.

import { createHash } from "node:crypto";

/** Deterministic JSON: object keys sorted recursively. */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Build the audit record for one agent decision.
 * @param {object} args { feed, plan, verdict } — feed snapshot, planner
 *   output, and guardrail verdict ({ accepted, violations }).
 * @returns record with planHash (sha256 of canonical plan+feed) and
 *   recordHash (sha256 over the whole record, the value anchored on-chain).
 */
export function buildAuditRecord({ feed, plan, verdict, intent = null }) {
  const planHash = sha256Hex(
    canonicalJson({
      feedTick: feed.tick,
      feedSeed: feed.seed,
      prices: feed.prices,
      targetWeights: plan.targetWeights,
      currentWeights: plan.currentWeights,
      portfolioUsd: plan.portfolioUsd,
    }),
  );
  const record = {
    agent: "StockGuard Agent",
    version: "0.2.0",
    feedSource: feed.source,
    feedNetwork: feed.network,
    feedTick: feed.tick,
    asOf: feed.asOf,
    planHash,
    // Provenance for natural-language requests: the exact words the human
    // typed and every parser warning. Covered by recordHash below, so the
    // request cannot be quietly rewritten after the decision.
    intent: intent
      ? { text: intent.text, warnings: intent.warnings ?? [] }
      : null,
    accepted: verdict.accepted,
    violations: verdict.violations,
    memo: plan.memo,
  };
  record.recordHash = sha256Hex(canonicalJson(record));
  return record;
}
