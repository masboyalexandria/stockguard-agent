// StockGuard price feed.
//
// HONESTY LABEL: this is a MOCK testnet feed. Prices are generated
// deterministically from a seed so every run is reproducible and auditable.
// They are NOT live market prices and must never be presented as such.
// The module interface (`getPrices`) is the seam where a real Base Sepolia
// oracle read can be dropped in without touching planner/guardrail code.

export const FEED_SOURCE = "MOCK_TESTNET_FEED";
export const FEED_NETWORK = "Base Sepolia (testnet, simulated prices)";

// Tokenized-stock symbols the agent is allowed to reason about.
// Symbols use the "c" suffix convention for tokenized equities.
export const SUPPORTED_SYMBOLS = ["NVDAc", "AAPLc", "MSFTc", "TSLAc", "SPYc"];

// Reference (seed) prices in USD. These are illustrative testnet values,
// chosen near round numbers so demo arithmetic is easy to verify by hand.
const SEED_PRICES = {
  NVDAc: 180.0,
  AAPLc: 250.0,
  MSFTc: 500.0,
  TSLAc: 320.0,
  SPYc: 600.0,
};

// Small deterministic PRNG (mulberry32) so a given (seed, tick) always
// yields the same price path — reproducibility is an audit feature.
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSymbol(symbol) {
  let h = 2166136261;
  for (let i = 0; i < symbol.length; i++) {
    h ^= symbol.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Price for one symbol at one tick. Tick 0 is the seed price; each later
 * tick moves by at most +/-1.5% (bounded random walk).
 */
export function priceAt(symbol, tick = 0, seed = 42) {
  if (!Object.hasOwn(SEED_PRICES, symbol)) {
    throw new Error(`unsupported symbol: ${symbol}`);
  }
  if (!Number.isInteger(tick) || tick < 0) {
    throw new Error(`tick must be a non-negative integer, got ${tick}`);
  }
  const rng = mulberry32((seed ^ hashSymbol(symbol)) >>> 0);
  let price = SEED_PRICES[symbol];
  for (let t = 0; t < tick; t++) {
    const drift = (rng() - 0.5) * 0.03; // +/-1.5%
    price = price * (1 + drift);
  }
  return Math.round(price * 100) / 100;
}

/**
 * Snapshot of all supported prices at a tick.
 * Returns { source, network, tick, asOf, prices: { SYM: usd } }.
 */
export function getPrices({ tick = 0, seed = 42 } = {}) {
  const prices = {};
  for (const symbol of SUPPORTED_SYMBOLS) {
    prices[symbol] = priceAt(symbol, tick, seed);
  }
  return {
    source: FEED_SOURCE,
    network: FEED_NETWORK,
    tick,
    seed,
    // Deterministic pseudo-timestamp: tick N maps to a fixed epoch offset
    // so hashes over snapshots are stable across runs and machines.
    asOf: new Date(Date.UTC(2026, 11, 8, 0, 0, 0) + tick * 60_000).toISOString(),
    prices,
  };
}
