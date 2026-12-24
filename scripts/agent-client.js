#!/usr/bin/env node
/**
 * OrbitPay autonomous agent client (x402-inspired flow on Stellar testnet).
 *
 * 1. GET /api/report -> HTTP 402 with PAYMENT-REQUIRED / X-PAYMENT-REQUIRED headers
 * 2. Decode the machine-readable payment requirement from the headers
 * 3. Pay on-chain directly from AGENT_SECRET_KEY (Horizon payment or Soroban pay())
 * 4. Retry GET /api/report with X-PAYMENT (base64 JSON containing txHash + challengeId)
 * 5. Decode PAYMENT-RESPONSE and print the unlocked report
 *
 * Usage:
 *   AGENT_SECRET_KEY=S... node scripts/agent-client.js [--mode auto|horizon|soroban] [--asset XLM]
 *
 * Uses .env automatically (AGENT_SECRET_KEY, or DEMO_PAYER_SECRET_KEY as fallback).
 * NEVER use a mainnet secret here; this script refuses Stellar mainnet.
 */
import "dotenv/config";
import * as StellarSdk from "@stellar/stellar-sdk";

const args = process.argv.slice(2);
function arg(name, fallback = null) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const BASE_URL = (arg("--base-url", process.env.ORBITPAY_URL || "http://localhost:3000")).replace(/\/$/, "");
const MODE = (arg("--mode", process.env.AGENT_PAYMENT_MODE || "auto")).toLowerCase();
const ASSET = (arg("--asset", "XLM")).toUpperCase();
const SECRET = (process.env.AGENT_SECRET_KEY || process.env.DEMO_PAYER_SECRET_KEY || "").trim();

function decodeHeader(value) {
  if (!value) return null;
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    return null;
  }
}
function encodeHeader(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

async function payHorizon(accept, keypair, horizonUrl, networkPassphrase) {
  const server = new StellarSdk.Horizon.Server(horizonUrl);
  const account = await server.loadAccount(keypair.publicKey());
  const asset = accept.asset.type === "native"
    ? StellarSdk.Asset.native()
    : new StellarSdk.Asset(accept.asset.code, accept.asset.issuer);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase
  })
    .addOperation(StellarSdk.Operation.payment({
      destination: accept.payTo,
      asset,
      amount: String(accept.amount)
    }))
    .addMemo(StellarSdk.Memo.text(accept.memo))
    .setTimeout(120)
    .build();
  tx.sign(keypair);
  const result = await server.submitTransaction(tx);
  return { hash: result.hash, mode: "horizon" };
}

async function paySoroban(accept, keypair, rpcUrl, networkPassphrase) {
  const contractId = accept.extra?.contractId;
  if (!contractId) throw new Error("402 header did not include a Soroban contract ID.");
  const server = new StellarSdk.rpc.Server(rpcUrl);
  const account = await server.getAccount(keypair.publicKey());
  const contract = new StellarSdk.Contract(contractId);
  let tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase
  })
    .addOperation(contract.call(
      "pay",
      StellarSdk.Address.fromString(keypair.publicKey()).toScVal(),
      StellarSdk.nativeToScVal(accept.challengeId, { type: "string" })
    ))
    .setTimeout(120)
    .build();
  tx = await server.prepareTransaction(tx);
  tx.sign(keypair);
  const sent = await server.sendTransaction(tx);
  const hash = sent.txHash || sent.hash;
  if (sent.status !== "PENDING" && sent.status !== "SUCCESS") {
    throw new Error(`Soroban submission failed: ${sent.status} ${sent.errorResultXdr || ""}`);
  }
  for (let i = 0; i < 30; i++) {
    const r = await server.getTransaction(hash);
    if (r.status === StellarSdk.rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash, mode: "soroban", confirmed: true };
    }
    if (r.status === StellarSdk.rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error("Soroban transaction failed on-chain.");
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { hash, mode: "soroban", confirmed: false };
}

async function main() {
  if (!SECRET) {
    console.error("Set AGENT_SECRET_KEY (or DEMO_PAYER_SECRET_KEY) to a funded testnet secret in .env.");
    process.exit(1);
  }
  const keypair = StellarSdk.Keypair.fromSecret(SECRET);
  console.log(`Agent wallet: ${keypair.publicKey()}`);

  const first = await fetch(`${BASE_URL}/api/report?asset=${encodeURIComponent(ASSET)}`);
  if (first.status !== 402) {
    const body = await first.json();
    console.log("Report was already unlocked (no payment needed):", body?.report?.title || body);
    return;
  }

  const required = decodeHeader(first.headers.get("payment-required") || first.headers.get("x-payment-required"));
  if (!required?.accepts?.length) {
    throw new Error("402 response did not contain a decodable PAYMENT-REQUIRED header.");
  }
  const accept = required.accepts[0];
  const challenge = await first.json();
  console.log("Received 402 challenge:", {
    x402Version: required.x402Version,
    network: accept.network,
    challengeId: accept.challengeId,
    amount: `${accept.amount} ${accept.asset.code}`,
    payTo: accept.payTo,
    memo: accept.memo,
    sorobanAvailable: Boolean(accept.extra?.contractId)
  });
  console.log("Why this is x402-inspired: the 402 response carries machine-readable payment requirements in HTTP headers so an agent can pay and retry without a browser.");

  const networkPassphrase = accept.network === "mainnet"
    ? StellarSdk.Networks.PUBLIC
    : StellarSdk.Networks.TESTNET;
  if (networkPassphrase === StellarSdk.Networks.PUBLIC) {
    throw new Error("Refusing to pay on mainnet from this demo agent.");
  }

  let chosen = MODE;
  if (chosen === "auto") {
    chosen = accept.extra?.contractId && accept.asset.type === "native" && Number(accept.amount) === 1
      ? "soroban"
      : "horizon";
  }
  console.log(`Paying via ${chosen}...`);
  const horizonUrl = challenge.payment?.horizonUrl || "https://horizon-testnet.stellar.org";
  const rpcUrl = accept.extra?.rpcUrl || "https://soroban-testnet.stellar.org";
  const paid = chosen === "soroban"
    ? await paySoroban(accept, keypair, rpcUrl, networkPassphrase)
    : await payHorizon(accept, keypair, horizonUrl, networkPassphrase);
  console.log(`On-chain tx (${paid.mode}): ${paid.hash}`);

  // Standard x402-style retry: X-PAYMENT header with the proof + challenge ID.
  const xPayment = encodeHeader({
    x402Version: 1,
    scheme: required.scheme,
    network: accept.network,
    challengeId: accept.challengeId,
    txHash: paid.hash
  });
  const second = await fetch(
    `${BASE_URL}/api/report?challengeId=${encodeURIComponent(accept.challengeId)}`,
    { headers: { "X-PAYMENT": xPayment } }
  );
  const unlocked = await second.json();
  if (second.status !== 200 || !unlocked.unlocked) {
    throw new Error(`Unlock failed (${second.status}): ${JSON.stringify(unlocked)}`);
  }

  const paymentResponse = decodeHeader(second.headers.get("payment-response"));
  console.log("PAYMENT-RESPONSE header:", paymentResponse);
  console.log("PAYMENT-RESPONSE verification mode:", second.headers.get("x-orbitpay-verification-mode"));
  console.log("Unlocked report:", JSON.stringify(unlocked.report, null, 2));
  console.log(`Explorer: https://stellar.expert/explorer/testnet/tx/${paid.hash}`);
}

main().catch((e) => {
  console.error("Agent failed:", e?.response?.data || e?.message || e);
  process.exit(1);
});
