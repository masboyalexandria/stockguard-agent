// StockGuard Agent — orchestrates one planning cycle:
//   feed snapshot -> allocation plan -> guardrail verdict -> audit record.
//
// The agent NEVER executes trades. Its only outputs are a plan (or a
// refusal with reasons) and an audit record whose hash is anchored
// on Base Sepolia.

import { getPrices } from "./feed.js";
import { buildPlan, valuePositions } from "./planner.js";
import { evaluatePlan } from "./guardrails.js";
import { buildAuditRecord } from "./audit.js";
import { parseIntent } from "./intent.js";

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
export function runAgent({ positions, targetWeights, jurisdiction, tick = 0, seed = 42, caps, intent = null }) {
  const feed = getPrices({ tick, seed });
  const plan = buildPlan({ positions, prices: feed.prices, targetWeights, jurisdiction });
  const verdict = evaluatePlan(plan, caps);
  const audit = buildAuditRecord({ feed, plan, verdict, intent });
  return { feed, plan, verdict, audit };
}

/**
 * Run one planning cycle from a plain-language request, e.g.
 * "put 30% in NVDA, 25% in Apple, keep SPY at 20%".
 * A "keep" mention resolves to the position's current weight; a keep for a
 * symbol not currently held resolves to 0 with a warning. The parsed
 * weights go through the same guardrails as any other plan — natural
 * language is an input format, not a bypass.
 */
export function runAgentFromText({ positions, text, jurisdiction, tick = 0, seed = 42, caps }) {
  const parsed = parseIntent(text);
  const feed = getPrices({ tick, seed });
  const { weights: currentWeights } = valuePositions(positions, feed.prices);

  const warnings = [...parsed.warnings];
  const targetWeights = {};
  for (const [symbol, weight] of Object.entries(parsed.targetWeights)) {
    if (weight === null) {
      targetWeights[symbol] = currentWeights[symbol] ?? 0;
      if (!(symbol in currentWeights)) {
        warnings.push(`"keep ${symbol}" but ${symbol} is not currently held; treated as 0%.`);
      }
    } else {
      targetWeights[symbol] = weight;
    }
  }

  const result = runAgent({
    positions,
    targetWeights,
    jurisdiction,
    tick,
    seed,
    caps,
    intent: { text, warnings },
  });
  return { ...result, intent: { text, parsed, warnings } };
}
