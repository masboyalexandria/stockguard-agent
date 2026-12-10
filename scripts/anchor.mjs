#!/usr/bin/env node
// Anchor StockGuard decision records on Base Sepolia.
//
// Usage:
//   STOCKGUARD_KEY_FILE=/path/to/key.txt node scripts/anchor.mjs [--deploy] [--contract 0x...]
//
// The key file contains a single 0x-prefixed private key for a TESTNET
// operational wallet. Never commit it; never use a mainnet key here.
// Without --contract (or a saved deployments/base-sepolia.json), pass
// --deploy to deploy contracts/PlanAudit.sol first (compiled with solc).
//
// Day-3 (10 Dec 2026): live anchoring on Base Sepolia. Anchors the two
// natural-language demo decisions (one accepted, one refused).
// Requires: npm i ethers solc (dev only).

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentFromText } from "../src/agent.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
const DEPLOY_FILE = join(root, "deployments", "base-sepolia.json");

function loadKey() {
  const keyFile = process.env.STOCKGUARD_KEY_FILE;
  if (!keyFile) throw new Error("set STOCKGUARD_KEY_FILE to the testnet key file path");
  const key = readFileSync(keyFile, "utf8").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("key file does not contain a 0x private key");
  return key;
}

async function compilePlanAudit() {
  const solc = (await import("solc")).default;
  const source = readFileSync(join(root, "contracts", "PlanAudit.sol"), "utf8");
  const input = {
    language: "Solidity",
    sources: { "PlanAudit.sol": { content: source } },
    settings: { outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (output.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = output.contracts["PlanAudit.sol"].PlanAudit;
  return { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
}

async function main() {
  const { ethers } = await import("ethers");
  const provider = new ethers.JsonRpcProvider(RPC);
  const wallet = new ethers.Wallet(loadKey(), provider);
  console.log(`agent wallet: ${wallet.address}`);
  console.log(`network: Base Sepolia via ${RPC}`);

  const args = process.argv.slice(2);
  let contractAddress = null;
  const ci = args.indexOf("--contract");
  if (ci >= 0) contractAddress = args[ci + 1];
  if (!contractAddress && existsSync(DEPLOY_FILE)) {
    contractAddress = JSON.parse(readFileSync(DEPLOY_FILE, "utf8")).contract;
  }

  const { abi, bytecode } = await compilePlanAudit();
  let deployTx = null;
  if (!contractAddress) {
    if (!args.includes("--deploy")) {
      throw new Error("no contract known: pass --deploy or --contract 0x...");
    }
    const factory = new ethers.ContractFactory(abi, bytecode, wallet);
    const contract = await factory.deploy();
    const deployReceipt = await contract.deploymentTransaction().wait();
    deployTx = deployReceipt.hash;
    contractAddress = await contract.getAddress();
    mkdirSync(dirname(DEPLOY_FILE), { recursive: true });
    writeFileSync(
      DEPLOY_FILE,
      JSON.stringify(
        { contract: contractAddress, network: "base-sepolia", deployedBy: wallet.address, deployTx },
        null,
        2,
      ),
    );
    console.log(`PlanAudit deployed: ${contractAddress} tx=${deployTx}`);
  }

  const audit = new ethers.Contract(contractAddress, abi, wallet);

  // The two natural-language demo decisions: one accepted, one refused.
  // Both decisions are anchored — refusals are evidence too.
  const book = { NVDAc: 10, SPYc: 5 };
  const scenarios = [
    {
      name: "natural-language-accepted",
      positions: book,
      text: "Put 30% in NVDA and 25% in Apple, keep SPY at 20%",
      jurisdiction: "ID",
      tick: 12,
    },
    {
      name: "natural-language-refused",
      positions: book,
      text: "go all in on NVDA",
      jurisdiction: "ID",
      tick: 12,
    },
  ];

  const results = [];
  for (const s of scenarios) {
    const { verdict, audit: record } = runAgentFromText(s);
    const tx = await audit.anchor(
      "0x" + record.recordHash,
      "0x" + record.planHash,
      verdict.accepted,
      record.feedTick,
    );
    const receipt = await tx.wait();
    console.log(`${s.name}: accepted=${verdict.accepted} tx=${receipt.hash}`);
    results.push({
      scenario: s.name,
      request: s.text,
      accepted: verdict.accepted,
      tx: receipt.hash,
      recordHash: record.recordHash,
      planHash: record.planHash,
      feedTick: record.feedTick,
    });
  }

  // Read back the on-chain records and verify they match the local hashes.
  const count = Number(await audit.decisionCount());
  for (let i = 0; i < results.length; i++) {
    const onchain = await audit.getDecision(count - results.length + i);
    const match =
      onchain.recordHash.toLowerCase() === "0x" + results[i].recordHash.toLowerCase() &&
      onchain.planHash.toLowerCase() === "0x" + results[i].planHash.toLowerCase() &&
      onchain.accepted === results[i].accepted;
    console.log(`verify ${results[i].scenario}: onchainMatch=${match}`);
    if (!match) throw new Error(`on-chain record mismatch for ${results[i].scenario}`);
    results[i].onchainMatch = true;
    results[i].onchainIndex = count - results.length + i;
  }

  const outFile = join(root, "deployments", "anchors.json");
  writeFileSync(outFile, JSON.stringify({ contract: contractAddress, deployTx, anchors: results }, null, 2));
  console.log(`wrote ${outFile}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
