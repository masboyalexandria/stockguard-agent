# StockGuard Agent

**An agent that plans tokenized-stock allocations inside hard risk caps — and refuses plans that break them. It plans and refuses; it never trades for you.**

Built for Base Stocks Maxxing Season, Agentic Stock Finance track. Runs on Base Sepolia testnet.

**Live demo:** https://masboyalexandria.github.io/stockguard-agent/ — the three anchored records below (two decisions + Builder Code attribution re-anchor), with risk memos and explorer links.

**On-chain proof (Base Sepolia, `PlanAudit` contract [`0x384AEd2Dd42805f8Ff2918759dc1f60677964A2B`](https://sepolia.basescan.org/address/0x384AEd2Dd42805f8Ff2918759dc1f60677964A2B)):**

- Deploy tx: [`0xdd8ee4b400c9daa2b259eace9b1e2acd4ad74c29e641d8616d5a1c93bb3f815f`](https://sepolia.basescan.org/tx/0xdd8ee4b400c9daa2b259eace9b1e2acd4ad74c29e641d8616d5a1c93bb3f815f)
- *"Put 30% in NVDA and 25% in Apple, keep SPY at 20%"* → **ACCEPTED**, anchor tx [`0x380b28ac910b02ae03a52a00d779299a50a9ca2b8af07eda70ea16d8aa2c1231`](https://sepolia.basescan.org/tx/0x380b28ac910b02ae03a52a00d779299a50a9ca2b8af07eda70ea16d8aa2c1231), recordHash `b8060ea4d51fac5ad3c0e5b8fa9c666bf5fcb26bedad5665830c28612a0563b0`
- *"go all in on NVDA"* → **REFUSED** (3 caps), anchor tx [`0x62455d3eb2cdd6a06898cce646483cad2e296628cf9b420dc6667baa71698b1a`](https://sepolia.basescan.org/tx/0x62455d3eb2cdd6a06898cce646483cad2e296628cf9b420dc6667baa71698b1a), recordHash `2ddf3583e1672732ef6bd9f299f9ca28bd0328433dc6e5eeba3e88b6af316750`
- **Builder Code attribution re-anchor** (11 Dec 2026): the accepted decision re-anchored with ERC-8021 Builder Code `bc_vvqoqfbd` in the tx calldata, anchor tx [`0xfd0c14238c79c6cd5e14e8da692ac7ecc1e642a4e8651ae1d8f7aeaeac165665`](https://sepolia.basescan.org/tx/0xfd0c14238c79c6cd5e14e8da692ac7ecc1e642a4e8651ae1d8f7aeaeac165665) (block 70049051, on-chain index 2; suffix decoded from calldata: schemaId 0, codes = `bc_vvqoqfbd`)

All three on-chain records were read back from the contract and match the local hashes (`deployments/anchors.json`, `deployments/builder-code-test.json`); `decisionCount` = 3, verified 11 Dec 2026.

## See it in 10 seconds

```bash
node scripts/demo.mjs
```

Four scenarios, back to back:

1. **Compliant plan → ACCEPTED.** A $4,836.55 book (10 NVDAc + 5 SPYc) is re-planned to NVDAc 30% / AAPLc 25% / SPYc 20% — inside every cap, with a 25% cash buffer.
2. **Aggressive plan → REFUSED.** A 90%-in-NVDAc plan is rejected by three guardrails at once: single-name cap (35%), total equity cap (80%), per-plan turnover cap (50%). The refusal, with machine-readable reasons, is the safety evidence.
3. **Asked in plain words → ACCEPTED.** *"Put 30% in NVDA and 25% in Apple, keep SPY at 20%"* is parsed into the same plan as scenario 1 — same plan hash, but the record hash differs because the exact words are stored in the audit record.
4. **Plain words, still refused.** *"go all in on NVDA"* is parsed faithfully to 100% — and refused by the same three caps. Natural language is an input format, not a bypass.

Every decision — accept *and* refuse — is hashed into an audit record and anchored on Base Sepolia through the `PlanAudit` contract, so the plan you see is provably the plan the agent produced.

## What it does

| Step | What happens |
|---|---|
| 1. Read feed | Prices for NVDAc, AAPLc, MSFTc, TSLAc, SPYc from a testnet feed (see honesty note below) |
| 2. Plan | Target weights (set directly or parsed from a plain-language request), per-symbol notional deltas, and a risk memo stating concentration (largest name, top-two share, effective names/HHI), the cash buffer in USD, and the biggest single move |
| 3. Guardrail check | Hard caps: ≤35% single name, ≤80% total stock exposure, ≤50% one-way turnover per plan, allowlist only, US-jurisdiction requests refused outright |
| 4. Audit | SHA-256 hash of plan + verdict (plus the exact request text for plain-language asks), anchored on Base Sepolia (`contracts/PlanAudit.sol`) |

## Ask in plain words

`runAgentFromText` accepts requests like *"Put 30% in NVDA and 25% in Apple, keep SPY at 20%"*, *"NVDA: 0.3"*, *"equal weight NVDA, AAPL and SPY"*, or *"semua ke Tesla"*. The parser (`src/intent.js`) is a fixed alias table plus explicit patterns — deterministic, no ML. Anything it cannot read becomes a warning in the audit record, never a silent guess: a symbol mentioned without a weight is left out and flagged, "keep X" resolves to X's current weight (0 with a warning if X is not held), and an over-100% ask is passed through so the guardrails refuse it on the record.

## What it deliberately does not do

- **No trade execution.** No orders, no swaps, no broker or exchange calls. Output is a plan for human review.
- **No US users.** Requests flagged as US jurisdiction are refused before planning. (Stocks Maxxing rules also make US-trading projects ineligible; StockGuard stays a planner for non-US users.)
- **No custody, no funds.** The audit contract holds nothing and moves nothing.

## Honesty note on prices

The bundled feed is a **mock testnet feed** (`MOCK_TESTNET_FEED`): prices are generated deterministically from a seed so every run is reproducible and the audit hashes are stable. They are **not live market prices**. The feed module is the single seam where a real Base Sepolia oracle read can replace the mock without touching planner or guardrail code.

## Run it

```bash
npm test          # 27 tests, node:test, zero dependencies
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
src/intent.js       plain-language request -> target weights (deterministic parser)
src/planner.js      valuation + allocation plan + risk memo (concentration, cash buffer, biggest move)
src/guardrails.js   hard caps; accept/refuse with reason codes
src/audit.js        canonical hashing of plan + decision
src/agent.js        one planning cycle: feed -> plan -> verdict -> audit
contracts/PlanAudit.sol   Base Sepolia audit anchor (no funds, no trading)
scripts/demo.mjs    the four demo scenarios
scripts/anchor.mjs  deploy + anchor decisions on Base Sepolia
test/               27 tests covering feed, intent parser, planner, guardrails, audit
```

## Status

Day 1 (8 Dec 2026): core agent, guardrails, audit hashing, contract + anchor script prepared; 13/13 tests green.
Day 2 (9 Dec 2026): plain-language intent parser (`runAgentFromText`), risk memo with concentration/cash-buffer/biggest-move facts, request text recorded in the audit record; 27/27 tests green. Base Sepolia anchoring wallet funded with testnet ETH.
Day 3 (10 Dec 2026): `PlanAudit` deployed on Base Sepolia and both natural-language demo decisions anchored (one accepted, one refused), on-chain records read back and verified against local hashes; static demo page published on GitHub Pages; 27/27 tests green.
Day 4 (11 Dec 2026): Builder Code `bc_vvqoqfbd` registered and integrated (ERC-8021 suffix on every anchor); attribution re-anchor verified on-chain (index 2, decisionCount = 3); demo page + README aligned to the three-record state.

Not financial advice. Testnet only.
