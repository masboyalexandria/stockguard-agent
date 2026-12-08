// StockGuard guardrails — hard risk caps checked BEFORE any plan is
// presented as actionable. The agent plans and refuses; it never trades.
//
// Design mirrors the SetPay pattern: a ceiling is approved once, the agent
// works inside cap + allowlist, and any plan that would breach a cap is
// refused with machine-readable reasons (the refusal itself is the safety
// evidence shown in the demo).

import { SUPPORTED_SYMBOLS } from "./feed.js";

export const DEFAULT_CAPS = Object.freeze({
  // No single name may exceed this share of portfolio value.
  maxSingleNameWeight: 0.35,
  // Total tokenized-stock exposure may not exceed this share
  // (the remainder stays in cash / stablecoins by construction).
  maxEquityWeight: 0.8,
  // A single plan may not turn over more than this share of the portfolio
  // (one-way turnover: half the sum of absolute weight changes).
  maxTurnoverWeight: 0.5,
  // Plans are only produced for portfolios at or above this notional (USD),
  // below which rounding noise dominates any allocation advice.
  minPortfolioUsd: 100,
  // Symbols the agent may include. Anything else is refused outright.
  allowlist: [...SUPPORTED_SYMBOLS],
});

/**
 * Evaluate a candidate plan against the caps.
 * @param {object} plan  { targetWeights: {SYM: w}, currentWeights: {SYM: w},
 *                         portfolioUsd: number, jurisdiction: string }
 * @param {object} caps  partial overrides merged over DEFAULT_CAPS
 * @returns {{ accepted: boolean, violations: Array<{code, detail}> }}
 */
export function evaluatePlan(plan, caps = {}) {
  const c = { ...DEFAULT_CAPS, ...caps };
  const violations = [];
  const fail = (code, detail) => violations.push({ code, detail });

  // Jurisdiction gate: this agent does not serve US users. The Stocks
  // Maxxing rules make projects that enable trading for US users
  // ineligible; StockGuard goes further and refuses to even plan for a
  // US-jurisdiction request.
  if (plan.jurisdiction === "US") {
    fail("US_JURISDICTION", "StockGuard does not plan allocations for US users.");
  }

  if (!(plan.portfolioUsd >= c.minPortfolioUsd)) {
    fail(
      "PORTFOLIO_TOO_SMALL",
      `portfolio $${plan.portfolioUsd} is below the $${c.minPortfolioUsd} planning floor.`,
    );
  }

  const targets = plan.targetWeights ?? {};
  const current = plan.currentWeights ?? {};

  let equityWeight = 0;
  let absDeltaSum = 0;
  for (const [symbol, weight] of Object.entries(targets)) {
    if (!c.allowlist.includes(symbol)) {
      fail("NOT_ALLOWLISTED", `${symbol} is not on the allowlist.`);
      continue;
    }
    if (typeof weight !== "number" || Number.isNaN(weight) || weight < 0) {
      fail("INVALID_WEIGHT", `${symbol} weight ${weight} is not a non-negative number.`);
      continue;
    }
    if (weight > c.maxSingleNameWeight) {
      fail(
        "SINGLE_NAME_CAP",
        `${symbol} target ${(weight * 100).toFixed(1)}% exceeds the ${(c.maxSingleNameWeight * 100).toFixed(0)}% single-name cap.`,
      );
    }
    equityWeight += weight;
    absDeltaSum += Math.abs(weight - (current[symbol] ?? 0));
  }
  // Symbols being fully exited also count toward turnover.
  for (const [symbol, weight] of Object.entries(current)) {
    if (!(symbol in targets)) absDeltaSum += weight;
  }
  // One-way turnover: selling A to buy B is one turn of the money, not two.
  const turnover = absDeltaSum / 2;

  if (equityWeight > c.maxEquityWeight) {
    fail(
      "EQUITY_CAP",
      `total stock exposure ${(equityWeight * 100).toFixed(1)}% exceeds the ${(c.maxEquityWeight * 100).toFixed(0)}% equity cap.`,
    );
  }
  if (turnover > c.maxTurnoverWeight) {
    fail(
      "TURNOVER_CAP",
      `plan turnover ${(turnover * 100).toFixed(1)}% exceeds the ${(c.maxTurnoverWeight * 100).toFixed(0)}% per-plan cap.`,
    );
  }

  return { accepted: violations.length === 0, violations };
}
