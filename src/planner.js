// StockGuard planner — turns (positions, prices, intent) into an
// allocation PLAN: target weights, per-symbol notional deltas, and a
// plain-language risk memo. It produces a plan only; execution is
// deliberately out of scope (no orders, no swaps, no broker calls).

import { SUPPORTED_SYMBOLS } from "./feed.js";

const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 10000) / 10000;

/**
 * Value a position book against a price snapshot.
 * @param {object} positions { SYM: shares }
 * @param {object} prices    { SYM: usdPerShare }
 * @returns {{ totalUsd, weights: {SYM: w}, values: {SYM: usd} }}
 */
export function valuePositions(positions, prices) {
  const values = {};
  let totalUsd = 0;
  for (const [symbol, shares] of Object.entries(positions)) {
    if (!SUPPORTED_SYMBOLS.includes(symbol)) {
      throw new Error(`unsupported symbol in positions: ${symbol}`);
    }
    if (!(shares >= 0)) throw new Error(`shares for ${symbol} must be >= 0`);
    values[symbol] = round2(shares * prices[symbol]);
    totalUsd += values[symbol];
  }
  totalUsd = round2(totalUsd);
  const weights = {};
  for (const [symbol, usd] of Object.entries(values)) {
    weights[symbol] = totalUsd > 0 ? round4(usd / totalUsd) : 0;
  }
  return { totalUsd, weights, values };
}

/**
 * Build an allocation plan toward the requested target weights.
 * The plan is a proposal: guardrails (guardrails.js) decide whether it
 * may be presented as actionable.
 *
 * @param {object} args
 * @param {object} args.positions      { SYM: shares } current book
 * @param {object} args.prices         { SYM: usd } snapshot prices
 * @param {object} args.targetWeights  { SYM: w } desired weights (sum <= 1)
 * @param {string} args.jurisdiction   ISO country code of the requester
 * @returns plan object with deltas and a risk memo
 */
export function buildPlan({ positions, prices, targetWeights, jurisdiction }) {
  const { totalUsd, weights: currentWeights, values } = valuePositions(positions, prices);

  const deltas = {};
  for (const symbol of SUPPORTED_SYMBOLS) {
    const target = targetWeights[symbol] ?? 0;
    const targetUsd = round2(target * totalUsd);
    const currentUsd = values[symbol] ?? 0;
    const deltaUsd = round2(targetUsd - currentUsd);
    deltas[symbol] = {
      currentWeight: currentWeights[symbol] ?? 0,
      targetWeight: round4(target),
      currentUsd,
      targetUsd,
      deltaUsd,
      // Indicative share delta at snapshot price — for the human's own
      // review only; StockGuard never places this trade.
      deltaShares: prices[symbol] ? round4(deltaUsd / prices[symbol]) : 0,
      action: deltaUsd > 0.01 ? "INCREASE" : deltaUsd < -0.01 ? "REDUCE" : "HOLD",
    };
  }

  const equityWeight = round4(
    Object.values(targetWeights).reduce((a, b) => a + b, 0),
  );
  const largest = Object.entries(targetWeights).sort((a, b) => b[1] - a[1])[0];

  const memo = [
    `Portfolio $${totalUsd.toFixed(2)} across ${Object.keys(positions).length} position(s).`,
    `Target stock exposure ${(equityWeight * 100).toFixed(1)}%; cash buffer ${((1 - equityWeight) * 100).toFixed(1)}%.`,
    largest
      ? `Largest target: ${largest[0]} at ${(largest[1] * 100).toFixed(1)}%.`
      : "No target positions requested.",
    "This is a plan for human review. StockGuard does not execute trades.",
  ].join(" ");

  return {
    portfolioUsd: totalUsd,
    currentWeights,
    targetWeights,
    deltas,
    jurisdiction,
    memo,
  };
}
