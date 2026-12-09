// StockGuard intent parser — turns a plain-language allocation request
// ("put 30% in NVDA, 25% in Apple, keep SPY at 20%") into target weights
// the planner can work with. Deliberately small and deterministic: a fixed
// alias table + a few explicit patterns, no ML, no guessing. Anything it
// cannot read becomes a warning, never a silent assumption — the
// guardrails still have the final say on whatever weights come out.
//
// Supported forms (English + Indonesian basics):
//   "30% NVDA" · "NVDA 30%" · "NVDA: 30%" · "30 percent in NVDA"
//   "NVDA 0.3" (decimal weight) · "all in on NVDA" / "semua ke NVDA" -> 100%
//   "keep SPY" / "pertahankan SPY" -> weight null (agent fills current weight)
//   "equal weight NVDA, AAPL and SPY" -> even split across the named names
// Aliases: NVDA/NVIDIA, AAPL/APPLE, MSFT/MICROSOFT, TSLA/TESLA, SPY/S&P 500.

import { SUPPORTED_SYMBOLS } from "./feed.js";

const ALIASES = {
  NVDAc: ["nvdac", "nvda", "nvidia"],
  AAPLc: ["aaplc", "aapl", "apple"],
  MSFTc: ["msftc", "msft", "microsoft"],
  TSLAc: ["tslac", "tsla", "tesla"],
  SPYc: ["spyc", "spy", "s&p 500", "s&p500", "sp500", "s&p"],
};

// Longest alias first so "nvdac" wins over "nvda" and "s&p 500" over "s&p".
const ALIAS_INDEX = Object.entries(ALIASES)
  .flatMap(([symbol, names]) => names.map((name) => ({ symbol, name })))
  .sort((a, b) => b.name.length - a.name.length);

const round4 = (n) => Math.round(n * 10000) / 10000;

function findSymbolMentions(lower) {
  const mentions = [];
  const taken = new Array(lower.length).fill(false);
  for (const { symbol, name } of ALIAS_INDEX) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(name, from);
      if (at === -1) break;
      const end = at + name.length;
      const before = at === 0 ? " " : lower[at - 1];
      const after = end >= lower.length ? " " : lower[end];
      const boundaryOk = !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
      const free = !taken.slice(at, end).some(Boolean);
      if (boundaryOk && free) {
        for (let i = at; i < end; i++) taken[i] = true;
        mentions.push({ symbol, start: at, end });
      }
      from = at + 1;
    }
  }
  return mentions.sort((a, b) => a.start - b.start);
}

const PCT_BEFORE = /(\d+(?:[.,]\d+)?)\s*(?:%|percent|persen|pct)\s*(?:in|into|to|ke|untuk|of)?\s*(?:the)?\s*$/;
const PCT_AFTER = /^\s*(?::|=|at|sebesar|to|ke)?\s*(\d+(?:[.,]\d+)?)\s*(?:%|percent|persen|pct)/;
const DECIMAL_AFTER = /^\s*(?::|=)\s*(0?\.\d+|1(?:\.0+)?)\b/;
const ALL_IN_BEFORE = /\b(?:all in|all-in|everything|semua|seluruhnya)\b[^,;]*$/;
const KEEP_BEFORE = /\b(?:keep|hold|maintain|pertahankan|tetap|biarkan)\b[^,;]*$/;

function parseNumber(raw) {
  return Number(raw.replace(",", "."));
}

/**
 * Parse a natural-language allocation request.
 * @param {string} text
 * @returns {{ targetWeights: {SYM: number|null}, mentions: Array,
 *             warnings: string[] }}
 *   A null weight means "keep the current weight" — the agent resolves it
 *   against the live book; the parser itself never invents a number.
 */
export function parseIntent(text) {
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error("intent text must be a non-empty string");
  }
  const lower = ` ${text.toLowerCase()} `;
  const warnings = [];
  const targetWeights = {};
  const mentions = [];

  const found = findSymbolMentions(lower);
  if (found.length === 0) {
    throw new Error(
      `no supported symbol found in intent (supported: ${SUPPORTED_SYMBOLS.join(", ")})`,
    );
  }

  const equalSplit = /\b(?:equal|equally|evenly|rata|seimbang)\b/.test(lower);

  for (const m of found) {
    const before = lower.slice(Math.max(0, m.start - 40), m.start);
    const after = lower.slice(m.end, m.end + 24);
    let weight = null;
    let how = null;

    const pctBefore = before.match(PCT_BEFORE);
    const pctAfter = after.match(PCT_AFTER);
    const decAfter = after.match(DECIMAL_AFTER);
    if (pctBefore) {
      weight = round4(parseNumber(pctBefore[1]) / 100);
      how = "percent-before";
    } else if (pctAfter) {
      weight = round4(parseNumber(pctAfter[1]) / 100);
      how = "percent-after";
    } else if (decAfter) {
      weight = round4(parseNumber(decAfter[1]));
      how = "decimal";
    } else if (ALL_IN_BEFORE.test(before)) {
      weight = 1;
      how = "all-in";
    } else if (KEEP_BEFORE.test(before)) {
      weight = null;
      how = "keep";
    } else if (equalSplit) {
      weight = null; // filled by the even split below
      how = "equal-split";
    }

    if (how === null) {
      warnings.push(
        `${m.symbol} was mentioned without a weight and was left out of the plan.`,
      );
      mentions.push({ symbol: m.symbol, weight: null, how: "unweighted" });
      continue;
    }
    if (m.symbol in targetWeights) {
      warnings.push(`${m.symbol} was mentioned more than once; the last weight wins.`);
    }
    targetWeights[m.symbol] = weight;
    mentions.push({ symbol: m.symbol, weight, how });
  }

  if (equalSplit) {
    const named = [...new Set(found.map((m) => m.symbol))];
    const share = round4(1 / named.length);
    for (const symbol of named) {
      if (targetWeights[symbol] === null || !(symbol in targetWeights)) {
        targetWeights[symbol] = share;
      }
    }
    warnings.push(
      `equal split applied: ${named.join(", ")} at ${(share * 100).toFixed(1)}% each (guardrails still apply).`,
    );
  }

  const usable = Object.keys(targetWeights).length;
  if (usable === 0) {
    throw new Error("intent named symbols but gave no usable weights");
  }

  return { targetWeights, mentions, warnings };
}
