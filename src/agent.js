// StockGuard Agent — orchestrates one planning cycle:
//   feed snapshot -> allocation plan -> guardrail verdict -> audit record.
//
// The agent NEVER executes trades. Its only outputs are a plan (or a
// refusal with reasons) and an audit record whose hash is anchored
// on Base Sepolia.

import { getPrices } from "./feed.js";
import { buildPlan } from "./planner.js";
import { evaluatePlan } from "./guardrails.js";
import { buildAuditRecord } from "./audit.js";

/**
 * Run one planning cycle.
 * @param {object} args
 * @param {object} args.positions      { SYM: shares }
 * @param {object} args.targetWeights  { SYM: w } desired weights
 * @param {string} args.jurisdiction   requester country code (e.g. "ID")
 * @param {number} [args.tick]         feed tick (default 0)
 * @param {number} [args.seed]         feed seed (default 42)
 * @param {object} [args.caps]         guardrail cap overrides
 */
export function runAgent({ positions, targetWeights, jurisdiction, tick = 0, seed = 42, caps }) {
  const feed = getPrices({ tick, seed });
  const plan = buildPlan({ positions, prices: feed.prices, targetWeights, jurisdiction });
  const verdict = evaluatePlan(plan, caps);
  const audit = buildAuditRecord({ feed, plan, verdict });
  return { feed, plan, verdict, audit };
}
