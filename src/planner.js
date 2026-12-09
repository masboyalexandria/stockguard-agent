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
  const ranked = Object.entries(targetWeights).sort((a, b) => b[1] - a[1]);
  const largest = ranked[0];

  // --- Risk facts (structured, so the memo and any UI quote the same numbers)
  const topWeight = largest ? round4(largest[1]) : 0;
  const topTwoWeight = round4(ranked.slice(0, 2).reduce((a, [, w]) => a + w, 0));
  // Herfindahl index over the STOCK SLEEVE (weights normalized by total
  // stock exposure, so the cash buffer does not dilute the reading):
  // 1.0 = one name holds the whole sleeve. Reported with the effective
  // number of names (1/HHI), which reads plainly: ~3 means the sleeve
  // behaves like three equal positions.
  const hhi =
    equityWeight > 0
      ? round4(ranked.reduce((a, [, w]) => a + (w / equityWeight) ** 2, 0))
      : 0;
  const effectiveNames = hhi > 0 ? round2(1 / hhi) : 0;
  const concentration =
    ranked.length === 0
      ? "no positions"
      : effectiveNames >= 4
        ? "spread out"
        : effectiveNames >= 2.5
          ? "moderate"
          : "concentrated";
  const cashBufferWeight = round4(1 - equityWeight);
  const cashBufferUsd = round2(cashBufferWeight * totalUsd);

  let largestChange = null;
  let changedCount = 0;
  for (const [symbol, d] of Object.entries(deltas)) {
    if (d.action !== "HOLD") changedCount++;
    if (!largestChange || Math.abs(d.deltaUsd) > Math.abs(largestChange.deltaUsd)) {
      largestChange = {
        symbol,
        fromWeight: d.currentWeight,
        toWeight: d.targetWeight,
        deltaUsd: d.deltaUsd,
        action: d.action,
      };
    }
  }

  const risk = {
    equityWeight,
    topName: largest ? largest[0] : null,
    topWeight,
    topTwoWeight,
    hhi,
    effectiveNames,
    concentration,
    cashBufferWeight,
    cashBufferUsd,
    largestChange,
    changedCount,
    positionCount: ranked.length,
  };

  const pct = (w) => `${(w * 100).toFixed(1)}%`;
  const memoParts = [
    `Portfolio $${totalUsd.toFixed(2)} across ${Object.keys(positions).length} position(s).`,
    `Target stock exposure ${pct(equityWeight)}; cash buffer $${cashBufferUsd.toFixed(2)} (${pct(cashBufferWeight)}) stays out of stocks.`,
  ];
  if (largest) {
    const sleeveShare = equityWeight > 0 ? topWeight / equityWeight : 0;
    memoParts.push(
      `Concentration: largest target ${largest[0]} at ${pct(topWeight)} of the portfolio (${pct(sleeveShare)} of the stock sleeve), top two ${pct(topTwoWeight)} combined — ${concentration} (≈${effectiveNames.toFixed(1)} effective names, HHI ${hhi.toFixed(2)}).`,
    );
  } else {
    memoParts.push("No target positions requested.");
  }
  if (largestChange && largestChange.action !== "HOLD") {
    memoParts.push(
      `Biggest move: ${largestChange.symbol} ${pct(largestChange.fromWeight)} -> ${pct(largestChange.toWeight)} (${largestChange.action} $${Math.abs(largestChange.deltaUsd).toFixed(2)}); ${changedCount} position(s) change.`,
    );
  } else {
    memoParts.push("No position changes: the plan holds the current book.");
  }
  memoParts.push("This is a plan for human review. StockGuard does not execute trades.");
  const memo = memoParts.join(" ");

  return {
    portfolioUsd: totalUsd,
    currentWeights,
    targetWeights,
    deltas,
    risk,
    jurisdiction,
    memo,
  };
}
