# StockGuard Agent

**An agent that plans tokenized-stock allocations inside hard risk caps — and refuses plans that break them. It plans and refuses; it never trades for you.**

Built for Base Stocks Maxxing Season, Agentic Stock Finance track. Runs on Base Sepolia testnet.

## See it in 10 seconds

```bash
node scripts/demo.mjs
```

Two scenarios, back to back:

1. **Compliant plan → ACCEPTED.** A $4,836.55 book (10 NVDAc + 5 SPYc) is re-planned to NVDAc 30% / AAPLc 25% / SPYc 20% — inside every cap, with a 25% cash buffer.
2. **Aggressive plan → REFUSED.** A 90%-in-NVDAc plan is rejected by three guardrails at once: single-name cap (35%), total equity cap (80%), per-plan turnover cap (50%). The refusal, with machine-readable reasons, is the safety evidence.

Every decision — accept *and* refuse — is hashed into an audit record and anchored on Base Sepolia through the `PlanAudit` contract, so the plan you see is provably the plan the agent produced.

## What it does

| Step | What happens |
|---|---|
| 1. Read feed | Prices for NVDAc, AAPLc, MSFTc, TSLAc, SPYc from a testnet feed (see honesty note below) |
| 2. Plan | Target weights, per-symbol notional deltas, and a plain-language risk memo |
| 3. Guardrail check | Hard caps: ≤35% single name, ≤80% total stock exposure, ≤50% one-way turnover per plan, allowlist only, US-jurisdiction requests refused outright |
| 4. Audit | SHA-256 hash of plan + verdict, anchored on Base Sepolia (`contracts/PlanAudit.sol`) |

## What it deliberately does not do

- **No trade execution.** No orders, no swaps, no broker or exchange calls. Output is a plan for human review.
- **No US users.** Requests flagged as US jurisdiction are refused before planning. (Stocks Maxxing rules also make US-trading projects ineligible; StockGuard stays a planner for non-US users.)
- **No custody, no funds.** The audit contract holds nothing and moves nothing.

## Honesty note on prices

The bundled feed is a **mock testnet feed** (`MOCK_TESTNET_FEED`): prices are generated deterministically from a seed so every run is reproducible and the audit hashes are stable. They are **not live market prices**. The feed module is the single seam where a real Base Sepolia oracle read can replace the mock without touching planner or guardrail code.

## Run it

```bash
npm test          # 13 tests, node:test, zero dependencies
node scripts/demo.mjs
```

Anchor the demo decisions on Base Sepolia (testnet key required, never committed):

```bash
npm i ethers solc   # dev-only, for the anchor script
STOCKGUARD_KEY_FILE=/path/to/testnet-key.txt node scripts/anchor.mjs --deploy
```

## Layout

```
src/feed.js         mock testnet price feed (deterministic, labeled)
src/planner.js      valuation + allocation plan + risk memo
src/guardrails.js   hard caps; accept/refuse with reason codes
src/audit.js        canonical hashing of plan + decision
src/agent.js        one planning cycle: feed -> plan -> verdict -> audit
contracts/PlanAudit.sol   Base Sepolia audit anchor (no funds, no trading)
scripts/demo.mjs    the two demo scenarios
scripts/anchor.mjs  deploy + anchor decisions on Base Sepolia
test/               13 tests covering feed, planner, guardrails, audit
```

## Status

Day 1 (8 Dec 2026): core agent, guardrails, audit hashing, contract + anchor script prepared; 13/13 tests green. On-chain anchoring and the static demo page land next, ahead of the 12 Dec 2026 submission deadline.

Not financial advice. Testnet only.
