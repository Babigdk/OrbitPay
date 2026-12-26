import "dotenv/config";
import express from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as StellarSdk from "@stellar/stellar-sdk";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = Number(process.env.PORT || 3000);
const NETWORK = (process.env.STELLAR_NETWORK || "testnet").toLowerCase();
const HORIZON_URL = process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
const MERCHANT_PUBLIC_KEY = process.env.MERCHANT_PUBLIC_KEY || "";
const PRICE_AMOUNT = String(process.env.PRICE_AMOUNT || "1");
const DEFAULT_ASSET = (process.env.PRICE_ASSET || "XLM").toUpperCase();
const CHALLENGE_TTL_MINUTES = Number(process.env.CHALLENGE_TTL_MINUTES || 15);

const PAYMENT_MODE = (process.env.PAYMENT_MODE || "horizon").toLowerCase(); // horizon | soroban | hybrid
const SOROBAN_RPC_URL = process.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org";
const SOROBAN_CONTRACT_ID = (process.env.SOROBAN_CONTRACT_ID || "").trim();
const SOROBAN_TOKEN_CONTRACT_ID = (process.env.SOROBAN_TOKEN_CONTRACT_ID || "").trim();
const SOROBAN_PRICE_STROOPS = String(process.env.SOROBAN_PRICE_STROOPS || "10000000");
// Optional testnet-only demo convenience payer (never committed; .env only).
const DEMO_PAYER_SECRET_KEY = (process.env.DEMO_PAYER_SECRET_KEY || "").trim();
let demoPayerKeypair = null;
if (DEMO_PAYER_SECRET_KEY) {
  try {
    demoPayerKeypair = StellarSdk.Keypair.fromSecret(DEMO_PAYER_SECRET_KEY);
    if (NETWORK === "mainnet") {
      demoPayerKeypair = null;
      console.warn("Demo payer is disabled on mainnet.");
    }
  } catch {
    console.warn("DEMO_PAYER_SECRET_KEY is invalid; demo-pay endpoint disabled.");
  }
}
function demoPayerEnabled() {
  return Boolean(demoPayerKeypair);
}

// Vercel Functions have a read-only filesystem except /tmp; local runs use ./data.
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : (process.env.VERCEL ? "/tmp/orbitpay-data" : path.join(__dirname, "data"));
const STORE_PATH = path.join(DATA_DIR, "receipts.json");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(STORE_PATH)) {
  fs.writeFileSync(STORE_PATH, JSON.stringify({ challenges: [], receipts: [] }, null, 2));
}

const horizonServer = new StellarSdk.Horizon.Server(HORIZON_URL);
const sorobanServer = new StellarSdk.rpc.Server(SOROBAN_RPC_URL, { allowHttp: SOROBAN_RPC_URL.startsWith("http://") });

function nowIso() {
  return new Date().toISOString();
}

function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
  } catch {
    return { challenges: [], receipts: [] };
  }
}

function saveStore(store) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function uid(prefix = "ch") {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function networkPassphrase() {
  return NETWORK === "mainnet" ? StellarSdk.Networks.PUBLIC : StellarSdk.Networks.TESTNET;
}

function getAssetConfig(code) {
  const upper = String(code || "").toUpperCase();
  if (upper === "XLM" || upper === "NATIVE") {
    return { code: "XLM", type: "native", issuer: null, label: "XLM (native)" };
  }
  if (upper === "USDC") {
    const issuer = process.env.USDC_ISSUER || "";
    return { code: "USDC", type: "credit", issuer, label: "USDC (testnet asset)" };
  }
  if (upper === "EURC") {
    const issuer = process.env.EURC_ISSUER || "";
    return { code: "EURC", type: "credit", issuer, label: "EURC (testnet asset)" };
  }
  if (upper === "CUSTOM") {
    const c = (process.env.CUSTOM_ASSET_CODE || "DEMOUSD").toUpperCase();
    const issuer = process.env.CUSTOM_ASSET_ISSUER || "";
    return { code: c, type: "credit", issuer, label: `${c} (custom test asset)` };
  }
  const customCode = (process.env.CUSTOM_ASSET_CODE || "").toUpperCase();
  if (customCode && upper === customCode) {
    return { code: customCode, type: "credit", issuer: process.env.CUSTOM_ASSET_ISSUER || "", label: `${customCode} (custom)` };
  }
  return null;
}

function listAcceptedAssets() {
  const candidates = [DEFAULT_ASSET, "XLM", "USDC", "EURC", "CUSTOM"];
  const seen = new Set();
  const out = [];
  for (const c of candidates) {
    const cfg = getAssetConfig(c);
    if (!cfg) continue;
    const key = `${cfg.code}:${cfg.issuer || "native"}`;
    if (seen.has(key)) continue;
    if (cfg.type === "credit" && !cfg.issuer) continue;
    seen.add(key);
    out.push({
      code: cfg.code,
      issuer: cfg.issuer,
      type: cfg.type,
      label: cfg.label,
      selectableId: c === "CUSTOM" ? "CUSTOM" : cfg.code
    });
  }
  if (!out.length) {
    out.push({ code: "XLM", issuer: null, type: "native", label: "XLM (native)", selectableId: "XLM" });
  }
  return out;
}

function normalizeAmount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function amountsGte(actual, required) {
  const a = normalizeAmount(actual);
  const r = normalizeAmount(required);
  if (!Number.isFinite(a) || !Number.isFinite(r)) return false;
  return a + 1e-9 >= r;
}

function challengeExpired(ch) {
  return new Date(ch.expiresAt).getTime() < Date.now();
}

function modeAllowsHorizon() {
  return PAYMENT_MODE === "horizon" || PAYMENT_MODE === "hybrid";
}
function modeAllowsSoroban() {
  return PAYMENT_MODE === "soroban" || PAYMENT_MODE === "hybrid";
}
function sorobanConfigured() {
  return Boolean(SOROBAN_CONTRACT_ID);
}

function expectedSorobanTokenContractId() {
  if (SOROBAN_TOKEN_CONTRACT_ID) return SOROBAN_TOKEN_CONTRACT_ID;
  // Default to native XLM SAC for the configured network (useful for demos).
  try {
    return StellarSdk.Asset.native().contractId(networkPassphrase());
  } catch {
    return "";
  }
}

function useStatelessChallenges() {
  return Boolean(process.env.VERCEL || process.env.STATELESS_CHALLENGES === "1");
}

function contractInfo() {
  return sorobanConfigured() ? {
    id: SOROBAN_CONTRACT_ID,
    rpcUrl: SOROBAN_RPC_URL,
    method: "pay",
    expectedTokenContractId: expectedSorobanTokenContractId() || null,
    expectedPriceStroops: SOROBAN_PRICE_STROOPS
  } : null;
}

function makeChallenge(assetChoice) {
  const accepted = listAcceptedAssets();
  const selected =
    accepted.find((a) => a.selectableId.toUpperCase() === String(assetChoice || DEFAULT_ASSET).toUpperCase()) ||
    accepted.find((a) => a.code.toUpperCase() === String(assetChoice || DEFAULT_ASSET).toUpperCase()) ||
    accepted[0];

  const challenge = {
    challengeId: uid("orb"),
    resource: "/api/report",
    amount: String(PRICE_AMOUNT),
    assetCode: selected.code,
    assetIssuer: selected.issuer,
    assetType: selected.type,
    destination: MERCHANT_PUBLIC_KEY,
    memo: `orbitpay:${crypto.randomBytes(4).toString("hex")}`,
    network: NETWORK,
    horizonUrl: HORIZON_URL,
    status: "pending",
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MINUTES * 60 * 1000).toISOString(),
    paymentMode: PAYMENT_MODE,
    contract: contractInfo()
  };
  // On serverless hosts, different invocations may not share /tmp state.
  // Encode the challenge parameters in the ID so any instance can verify the payment.
  if (useStatelessChallenges()) {
    const assetIndex = Math.max(0, accepted.findIndex((a) => a.code === selected.code && a.issuer === selected.issuer));
    const expSec = Math.floor(new Date(challenge.expiresAt).getTime() / 1000).toString(36);
    const memoHex = challenge.memo.slice("orbitpay:".length);
    challenge.challengeId = `orb_${expSec}_${memoHex}_${assetIndex.toString(36)}`;
  }
  return challenge;
}

function getChallenge(store, challengeId) {
  if (!challengeId) return null;
  const found = store.challenges.find((c) => c.challengeId === challengeId);
  if (found) return found;
  if (!useStatelessChallenges() || !MERCHANT_PUBLIC_KEY) return null;
  const m = /^orb_([0-9a-z]+)_([0-9a-f]{8})_([0-9a-z]+)$/i.exec(String(challengeId));
  if (!m) return null;
  const expiresAt = new Date(parseInt(m[1], 36) * 1000).toISOString();
  const asset = listAcceptedAssets()[parseInt(m[3], 36)];
  if (!asset || !Number.isFinite(new Date(expiresAt).getTime())) return null;
  return {
    challengeId,
    resource: "/api/report",
    amount: String(PRICE_AMOUNT),
    assetCode: asset.code,
    assetIssuer: asset.issuer,
    assetType: asset.type,
    destination: MERCHANT_PUBLIC_KEY,
    memo: `orbitpay:${m[2].toLowerCase()}`,
    network: NETWORK,
    horizonUrl: HORIZON_URL,
    status: "pending",
    createdAt: expiresAt,
    expiresAt,
    paymentMode: PAYMENT_MODE,
    contract: contractInfo()
  };
}

function upsertChallenge(store, challenge) {
  const i = store.challenges.findIndex((c) => c.challengeId === challenge.challengeId);
  if (i >= 0) store.challenges[i] = challenge;
  else store.challenges.push(challenge);
}

function encodePaymentHeader(payload) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

// x402-inspired response headers so agents can discover payment requirements
// from HTTP headers alone, without parsing the JSON body.
function apply402Headers(res, challenge) {
  const requirement = {
    x402Version: 1,
    scheme: "stellar-payment",
    network: challenge.network,
    resource: challenge.resource,
    accepts: [{
      scheme: "stellar-payment",
      network: challenge.network,
      amount: challenge.amount,
      asset: {
        code: challenge.assetCode,
        issuer: challenge.assetIssuer,
        type: challenge.assetType
      },
      payTo: challenge.destination,
      memo: challenge.memo,
      challengeId: challenge.challengeId,
      maxTimeoutSeconds: Math.max(0, Math.floor((new Date(challenge.expiresAt).getTime() - Date.now()) / 1000)),
      extra: {
        horizon: modeAllowsHorizon(),
        sorobanContract: modeAllowsSoroban() && sorobanConfigured(),
        contractId: SOROBAN_CONTRACT_ID || null,
        rpcUrl: SOROBAN_RPC_URL,
        method: "pay(buyer, challenge_id)"
      }
    }]
  };
  const encoded = encodePaymentHeader(requirement);
  res.set("PAYMENT-REQUIRED", encoded);
  res.set("X-PAYMENT-REQUIRED", encoded);
  res.set("X-ORBITPAY-CHALLENGE-ID", challenge.challengeId);
  res.set("X-ORBITPAY-NETWORK", challenge.network);
}

function applyPaymentResponseHeader(res, receipt) {
  res.set("PAYMENT-RESPONSE", encodePaymentHeader({
    x402Version: 1,
    success: true,
    txHash: receipt.txHash,
    challengeId: receipt.challengeId,
    verificationMode: receipt.verificationMode,
    network: receipt.network,
    explorerUrl: `https://stellar.expert/explorer/${receipt.network}/tx/${encodeURIComponent(receipt.txHash)}`
  }));
  res.set("X-ORBITPAY-VERIFICATION-MODE", receipt.verificationMode);
}

function build402(challenge, reason = "Payment required") {
  return {
    error: "payment_required",
    message: reason,
    protocol: "x402-inspired-stellar-mvp",
    payment: {
      challengeId: challenge.challengeId,
      network: challenge.network,
      horizonUrl: challenge.horizonUrl,
      destination: challenge.destination,
      amount: challenge.amount,
      asset: {
        code: challenge.assetCode,
        issuer: challenge.assetIssuer,
        type: challenge.assetType
      },
      memo: challenge.memo,
      expiresAt: challenge.expiresAt,
      modes: {
        configured: PAYMENT_MODE,
        horizon: {
          enabled: modeAllowsHorizon(),
          instructions: [
            "Send the exact asset/amount to destination on Stellar testnet.",
            "Include the memo text exactly as provided.",
            "Retry GET /api/report with header x-stellar-tx-hash or ?txHash=..."
          ]
        },
        sorobanContract: {
          enabled: modeAllowsSoroban(),
          configured: sorobanConfigured(),
          contractId: SOROBAN_CONTRACT_ID || null,
          rpcUrl: SOROBAN_RPC_URL,
          method: "pay(buyer, challenge_id)",
          instructions: sorobanConfigured() ? [
            "Invoke the Soroban contract pay() for this challenge_id from the buyer wallet/account.",
            "Submit the Soroban transaction hash to /api/report as txHash.",
            "Server verifies tx success on Soroban RPC and checks contract state is_paid(challenge_id)."
          ] : [
            "Deploy the included contract (contracts/orbitpay_access) and set SOROBAN_CONTRACT_ID to enable this mode."
          ]
        }
      }
    }
  };
}

async function verifyHorizonPaymentTx({ txHash, challenge }) {
  if (!MERCHANT_PUBLIC_KEY) {
    return { ok: false, reason: "Server is not configured with MERCHANT_PUBLIC_KEY." };
  }
  if (!txHash || typeof txHash !== "string") {
    return { ok: false, reason: "Missing tx hash." };
  }
  if (challengeExpired(challenge)) {
    return { ok: false, reason: "Challenge expired. Request a new challenge." };
  }

  let tx;
  try {
    tx = await horizonServer.transactions().transaction(txHash).call();
  } catch (e) {
    return { ok: false, reason: `Transaction not found on Horizon (${e?.message || "lookup failed"}).` };
  }

  if (!tx.successful) return { ok: false, reason: "Transaction was not successful." };
  if (tx.memo_type !== "text" || tx.memo !== challenge.memo) {
    return { ok: false, reason: "Transaction memo does not match challenge memo." };
  }

  let opsPage;
  try {
    opsPage = await horizonServer.operations().forTransaction(txHash).limit(100).call();
  } catch (e) {
    return { ok: false, reason: `Could not load transaction operations (${e?.message || "unknown error"}).` };
  }

  const ops = opsPage.records || [];
  const matches = [];

  for (const op of ops) {
    if (op.type !== "payment") continue;
    const to = op.to || op.to_muxed || null;
    if (to !== challenge.destination) continue;

    const isNative = op.asset_type === "native";
    const opCode = isNative ? "XLM" : op.asset_code;
    const opIssuer = isNative ? null : op.asset_issuer;

    const codeMatches = String(opCode).toUpperCase() === String(challenge.assetCode).toUpperCase();
    const issuerMatches = challenge.assetType === "native"
      ? isNative
      : String(opIssuer) === String(challenge.assetIssuer);

    if (!codeMatches || !issuerMatches) continue;
    if (!amountsGte(op.amount, challenge.amount)) continue;

    matches.push({
      type: op.type,
      amount: op.amount,
      assetCode: opCode,
      assetIssuer: opIssuer,
      from: op.from,
      to
    });
  }

  if (!matches.length) {
    return {
      ok: false,
      reason: "No matching payment operation found (check destination, asset, amount, and memo)."
    };
  }

  return {
    ok: true,
    mode: "horizon",
    tx: {
      hash: tx.hash,
      ledger: tx.ledger_attr,
      createdAt: tx.created_at,
      sourceAccount: tx.source_account,
      memo: tx.memo,
      successful: tx.successful,
      pagingToken: tx.paging_token
    },
    matches
  };
}

async function simulateContractIsPaid(challengeId) {
  if (!SOROBAN_CONTRACT_ID) throw new Error("SOROBAN_CONTRACT_ID is not configured.");
  if (!MERCHANT_PUBLIC_KEY) throw new Error("MERCHANT_PUBLIC_KEY is required for Soroban simulation source account.");

  const source = await sorobanServer.getAccount(MERCHANT_PUBLIC_KEY);
  const contract = new StellarSdk.Contract(SOROBAN_CONTRACT_ID);
  const tx = new StellarSdk.TransactionBuilder(source, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: networkPassphrase()
  })
    .addOperation(contract.call("is_paid", StellarSdk.nativeToScVal(challengeId, { type: "string" })))
    .setTimeout(30)
    .build();

  const sim = await sorobanServer.simulateTransaction(tx);
  if (StellarSdk.rpc.Api.isSimulationError(sim)) {
    const err = sim.error || "simulation error";
    throw new Error(`Soroban simulation failed: ${err}`);
  }
  const retval = sim.result?.retval;
  if (!retval) throw new Error("Soroban simulation returned no retval.");
  const native = StellarSdk.scValToNative(retval);
  return Boolean(native);
}

function innerTxFromEnvelope(envelopeXdr) {
  // @stellar/stellar-sdk 17 returns parsed XDR objects for getTransaction().envelopeXdr.
  if (envelopeXdr && typeof envelopeXdr === "object") {
    return envelopeXdr.v1?.tx || envelopeXdr.v0?.tx || envelopeXdr.feeBump?.tx?.innerTx?.v1?.tx || null;
  }
  if (typeof envelopeXdr === "string") {
    try {
      const env = StellarSdk.xdr.TransactionEnvelope.fromXDR(envelopeXdr, "base64");
      return env.v1?.()?.tx() || env.v0?.()?.tx() || null;
    } catch {
      return null;
    }
  }
  return null;
}

function extractSorobanContractCalls(envelopeXdr) {
  const tx = innerTxFromEnvelope(envelopeXdr);
  if (!tx) return [];
  const operations = typeof tx.operations === "function" ? tx.operations() : tx.operations || [];
  const calls = [];

  for (const op of operations) {
    try {
      // SDK 17 parsed XDR shape
      const body = typeof op.body === "function" ? op.body() : op.body;
      const hf = body?.invokeHostFunctionOp?.hostFunction || body?.invoke_host_function?.host_function;
      if (!hf) continue;

      let contractAddress;
      let functionName;
      let rawArgs;
      if (hf.type === "hostFunctionTypeInvokeContract" && hf.invokeContract) {
        const ic = hf.invokeContract;
        contractAddress = StellarSdk.Address.fromScAddress(ic.contractAddress).toString();
        functionName = Buffer.from(ic.functionName.bytes || []).toString("utf8");
        rawArgs = ic.args || [];
      } else if (typeof hf.switch === "function" && hf.switch() === StellarSdk.xdr.HostFunctionType.hostFunctionTypeInvokeContract()) {
        const ic = hf.invokeContract();
        contractAddress = StellarSdk.Address.fromScAddress(ic.contractAddress()).toString();
        functionName = ic.functionName().toString();
        rawArgs = ic.args() || [];
      } else if (hf.invoke_contract) {
        // Plain JSON form
        const ic = hf.invoke_contract;
        contractAddress = ic.contract_address;
        functionName = ic.function_name;
        rawArgs = ic.args || [];
      } else {
        continue;
      }

      calls.push({
        contractId: contractAddress || null,
        functionName: functionName || null,
        args: rawArgs.map((a) => (typeof a === "object" && a?.type ? StellarSdk.scValToNative(a) : a))
      });
    } catch {
      continue;
    }
  }
  return calls;
}

function sourceAccountFromEnvelope(envelopeXdr) {
  const tx = innerTxFromEnvelope(envelopeXdr);
  const sa = typeof tx?.sourceAccount === "function" ? tx.sourceAccount() : tx?.sourceAccount;
  if (sa && typeof sa.value === "function") {
    try {
      return StellarSdk.StrKey.encodeEd25519PublicKey(sa.value());
    } catch {
      return null;
    }
  }
  if (sa?.ed25519?.value) {
    try {
      return StellarSdk.StrKey.encodeEd25519PublicKey(sa.ed25519.value);
    } catch {
      return null;
    }
  }
  return null;
}

async function verifySorobanContractPayment({ txHash, challenge }) {
  if (!sorobanConfigured()) {
    return { ok: false, reason: "Soroban contract mode is not configured (missing SOROBAN_CONTRACT_ID)." };
  }
  if (!txHash || typeof txHash !== "string") {
    return { ok: false, reason: "Missing tx hash." };
  }
  if (challengeExpired(challenge)) {
    return { ok: false, reason: "Challenge expired. Request a new challenge." };
  }

  let tx;
  try {
    tx = await sorobanServer.getTransaction(txHash);
  } catch (e) {
    return { ok: false, reason: `Soroban transaction lookup failed (${e?.message || "unknown error"}).` };
  }

  if (tx.status === StellarSdk.rpc.Api.GetTransactionStatus.NOT_FOUND) {
    return { ok: false, reason: "Transaction not found on Soroban RPC (yet).", notFound: true };
  }
  if (tx.status !== StellarSdk.rpc.Api.GetTransactionStatus.SUCCESS) {
    return { ok: false, reason: `Soroban transaction status is ${tx.status}.` };
  }

  // Confirm the submitted tx actually invoked pay(buyer, challenge_id) on our contract.
  const calls = extractSorobanContractCalls(tx.envelopeXdr || tx.txXdr);
  // pay(buyer: Address, challenge_id: String)
  const payCall = calls.find(
    (c) =>
      c.contractId === SOROBAN_CONTRACT_ID &&
      c.functionName === "pay" &&
      (c.args[1] === challenge.challengeId || c.args[1]?.string === challenge.challengeId)
  );
  if (!payCall) {
    return {
      ok: false,
      reason: "Soroban tx does not call pay(buyer, challenge_id) on the configured contract for this challenge."
    };
  }
  const payer =
    typeof payCall.args[0] === "string" ? payCall.args[0] : payCall.args[0]?.address || null;

  let paid = false;
  try {
    paid = await simulateContractIsPaid(challenge.challengeId);
  } catch (e) {
    return { ok: false, reason: `Contract state check failed: ${e?.message || "unknown error"}`, contractCallMatched: true };
  }
  if (!paid) {
    return { ok: false, reason: "Contract reports challenge is not paid (is_paid returned false).", contractCallMatched: true };
  }

  return {
    ok: true,
    mode: "soroban",
    tx: {
      hash: txHash,
      ledger: tx.ledger,
      createdAt: tx.createdAt,
      status: tx.status,
      sourceAccount: sourceAccountFromEnvelope(tx.envelopeXdr) || payer
    },
    matches: [{
      type: "contract_call",
      contractId: SOROBAN_CONTRACT_ID,
      method: "pay",
      from: payer,
      challengeId: challenge.challengeId,
      note: "Verified by Soroban tx invocation + on-chain contract state (is_paid=true)"
    }]
  };
}

function parsedXPayment(req) {
  if (req._orbitpayXPayment !== undefined) return req._orbitpayXPayment;
  const raw = req.header("x-payment");
  if (!raw) return (req._orbitpayXPayment = null);
  const trimmed = String(raw).trim();
  const candidates = [trimmed];
  // x402-style clients send base64-encoded JSON in X-PAYMENT.
  if (/^[A-Za-z0-9+/=_-]+$/.test(trimmed) && trimmed.length > 8) {
    try {
      candidates.push(Buffer.from(trimmed, "base64").toString("utf8"));
    } catch {
      // ignore
    }
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return (req._orbitpayXPayment = parsed);
    } catch {
      // try next form
    }
  }
  // Allow a plain tx hash string in X-PAYMENT.
  return (req._orbitpayXPayment = { txHash: trimmed });
}

function getTxHashFromReq(req) {
  const xp = parsedXPayment(req);
  const xpHash = xp?.txHash || xp?.proof?.txHash;
  if (xpHash) return String(xpHash).trim();
  const h = req.header("x-stellar-tx-hash");
  if (h) return String(h).trim();
  if (req.query.txHash) return String(req.query.txHash).trim();
  if (req.query.tx) return String(req.query.tx).trim();
  return "";
}

function getChallengeIdFromReq(req) {
  const fromXPayment = parsedXPayment(req)?.challengeId;
  if (fromXPayment) return String(fromXPayment).trim();
  return String(req.query.challengeId || req.header("x-orbitpay-challenge-id") || "").trim();
}

function ensureMerchantConfigured(res) {
  if (MERCHANT_PUBLIC_KEY) return true;
  res.status(500).json({
    error: "server_not_configured",
    message: "MERCHANT_PUBLIC_KEY is not set. Run `npm run demo:setup` and configure .env."
  });
  return false;
}

async function verifyPayment({ txHash, challenge }) {
  const mode = PAYMENT_MODE;
  if (mode === "soroban") {
    return verifySorobanContractPayment({ txHash, challenge });
  }
  if (mode === "horizon") {
    return verifyHorizonPaymentTx({ txHash, challenge });
  }
  if (mode === "hybrid") {
    // Try Soroban first; fall back to Horizon unless this is clearly a Soroban pay() call
    // whose on-chain state check failed.
    if (sorobanConfigured()) {
      const sorobanResult = await verifySorobanContractPayment({ txHash, challenge });
      if (sorobanResult.ok) return sorobanResult;
      if (sorobanResult.contractCallMatched) return sorobanResult;
    }
    return verifyHorizonPaymentTx({ txHash, challenge });
  }
  return { ok: false, reason: `Unsupported PAYMENT_MODE: ${PAYMENT_MODE}` };
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    network: NETWORK,
    horizonUrl: HORIZON_URL,
    sorobanRpcUrl: SOROBAN_RPC_URL,
    merchantConfigured: Boolean(MERCHANT_PUBLIC_KEY),
    paymentMode: PAYMENT_MODE,
    sorobanConfigured: sorobanConfigured()
  });
});

app.get("/api/config", (_req, res) => {
  res.json({
    network: NETWORK,
    horizonUrl: HORIZON_URL,
    merchantPublicKey: MERCHANT_PUBLIC_KEY || null,
    priceAmount: PRICE_AMOUNT,
    acceptedAssets: listAcceptedAssets(),
    defaultAsset: DEFAULT_ASSET,
    challengeTtlMinutes: CHALLENGE_TTL_MINUTES,
    paymentMode: PAYMENT_MODE,
    demoPayer: {
      enabled: demoPayerEnabled(),
      publicKey: demoPayerKeypair?.publicKey() || null
    },
    contract: {
      enabled: modeAllowsSoroban(),
      configured: sorobanConfigured(),
      id: SOROBAN_CONTRACT_ID || null,
      rpcUrl: SOROBAN_RPC_URL,
      method: "pay(buyer, challenge_id)",
      readMethod: "is_paid(challenge_id)",
      expectedTokenContractId: expectedSorobanTokenContractId() || null,
      expectedPriceStroops: SOROBAN_PRICE_STROOPS
    },
    note: "MVP demo. Horizon mode verifies direct payments. Soroban mode verifies contract tx + on-chain contract state (is_paid)."
  });
});

app.post("/api/challenge", (req, res) => {
  if (!ensureMerchantConfigured(res)) return;
  const store = loadStore();
  const asset = req.body?.asset || DEFAULT_ASSET;
  const challenge = makeChallenge(asset);

  if (challenge.assetType === "credit" && !challenge.assetIssuer) {
    return res.status(400).json({
      error: "asset_not_configured",
      message: `Asset ${challenge.assetCode} requires an issuer. Set the corresponding *_ISSUER in .env.`
    });
  }

  upsertChallenge(store, challenge);
  saveStore(store);
  res.status(201).json({ challenge });
});

async function submitDemoHorizonPayment(challenge, keypair) {
  const account = await horizonServer.loadAccount(keypair.publicKey());
  const asset = challenge.assetType === "native"
    ? StellarSdk.Asset.native()
    : new StellarSdk.Asset(challenge.assetCode, challenge.assetIssuer);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: networkPassphrase()
  })
    .addOperation(StellarSdk.Operation.payment({
      destination: challenge.destination,
      asset,
      amount: String(challenge.amount)
    }))
    .addMemo(StellarSdk.Memo.text(challenge.memo))
    .setTimeout(120)
    .build();
  tx.sign(keypair);
  const result = await horizonServer.submitTransaction(tx);
  return { hash: result.hash, confirmed: true };
}

async function submitDemoSorobanPayment(challenge, keypair) {
  if (!sorobanConfigured()) throw new Error("SOROBAN_CONTRACT_ID is not configured.");
  if (challenge.assetType !== "native" || Number(challenge.amount) !== 1) {
    throw new Error("Demo Soroban pay() requires the native XLM 1 XLM challenge.");
  }
  const account = await sorobanServer.getAccount(keypair.publicKey());
  const contract = new StellarSdk.Contract(SOROBAN_CONTRACT_ID);
  let tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: networkPassphrase()
  })
    .addOperation(contract.call(
      "pay",
      StellarSdk.Address.fromString(keypair.publicKey()).toScVal(),
      StellarSdk.nativeToScVal(challenge.challengeId, { type: "string" })
    ))
    .setTimeout(120)
    .build();
  tx = await sorobanServer.prepareTransaction(tx);
  tx.sign(keypair);
  const sent = await sorobanServer.sendTransaction(tx);
  const hash = sent.txHash || sent.hash;
  if (sent.status !== "PENDING" && sent.status !== "SUCCESS") {
    throw new Error(`Soroban submission failed: ${sent.status} ${sent.errorResultXdr || ""}`);
  }
  for (let i = 0; i < 20; i++) {
    const r = await sorobanServer.getTransaction(hash);
    if (r.status === StellarSdk.rpc.Api.GetTransactionStatus.SUCCESS) return { hash, confirmed: true };
    if (r.status === StellarSdk.rpc.Api.GetTransactionStatus.FAILED) throw new Error("Soroban transaction failed on-chain.");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { hash, confirmed: false };
}

// Testnet-only convenience for demos where Freighter / browser extensions are unavailable.
// Still submits a real on-chain tx; the client must verify it via GET /api/report.
app.post("/api/demo-pay", async (req, res) => {
  if (!demoPayerEnabled()) {
    return res.status(503).json({
      error: "demo_payer_disabled",
      message: "Demo payer is not configured. Set DEMO_PAYER_SECRET_KEY (testnet only) or pay with Freighter / CLI."
    });
  }
  if (!ensureMerchantConfigured(res)) return;
  const store = loadStore();
  const challengeId = String(req.body?.challengeId || "").trim();
  const challenge = challengeId ? getChallenge(store, challengeId) : null;
  if (!challenge) {
    return res.status(400).json({ error: "challenge_not_found", message: "Request a challenge first." });
  }
  if (challenge.status === "paid") {
    return res.status(400).json({ error: "already_paid", message: "This challenge is already paid." });
  }
  if (challengeExpired(challenge)) {
    return res.status(400).json({ error: "challenge_expired", message: "Request a new challenge." });
  }

  const requestedMode = String(req.body?.mode || "").toLowerCase();
  const useSoroban = requestedMode === "soroban" || (PAYMENT_MODE === "soroban" && requestedMode !== "horizon");
  if (useSoroban && !sorobanConfigured()) {
    return res.status(400).json({ error: "soroban_not_configured", message: "SOROBAN_CONTRACT_ID is not configured." });
  }

  try {
    const result = useSoroban
      ? await submitDemoSorobanPayment(challenge, demoPayerKeypair)
      : await submitDemoHorizonPayment(challenge, demoPayerKeypair);
    res.json({
      ok: true,
      challengeId: challenge.challengeId,
      txHash: result.hash,
      mode: useSoroban ? "soroban" : "horizon",
      confirmed: result.confirmed,
      payer: demoPayerKeypair.publicKey(),
      explorerUrl: `https://stellar.expert/explorer/${NETWORK}/tx/${encodeURIComponent(result.hash)}`,
      next: `GET /api/report?challengeId=${challenge.challengeId}&txHash=${result.hash}`
    });
  } catch (e) {
    res.status(502).json({
      error: "demo_payment_failed",
      message: e?.response?.data || e?.message || "Payment submission failed."
    });
  }
});

app.get("/api/report", async (req, res) => {
  if (!ensureMerchantConfigured(res)) return;
  const store = loadStore();
  const txHash = getTxHashFromReq(req);
  const challengeId = getChallengeIdFromReq(req);

  let challenge = challengeId ? getChallenge(store, challengeId) : null;

  if (!challenge) {
    challenge = makeChallenge(req.query.asset || DEFAULT_ASSET);
    if (challenge.assetType === "credit" && !challenge.assetIssuer) {
      return res.status(400).json({
        error: "asset_not_configured",
        message: `Asset ${challenge.assetCode} requires an issuer. Set the corresponding *_ISSUER in .env or use XLM.`
      });
    }
    upsertChallenge(store, challenge);
    saveStore(store);
    apply402Headers(res, challenge);
    return res.status(402).json(build402(challenge, "Payment required to access /api/report."));
  }

  if (challenge.status === "paid" && challenge.txHash) {
    const receipt = store.receipts.find((r) => r.challengeId === challenge.challengeId) || null;
    applyPaymentResponseHeader(res, receipt || {
      txHash: challenge.txHash,
      challengeId: challenge.challengeId,
      verificationMode: challenge.verificationMode || "horizon",
      network: challenge.network
    });
    return res.json({
      ok: true,
      unlocked: true,
      challengeId: challenge.challengeId,
      txHash: challenge.txHash,
      report: buildReport(challenge),
      receipt
    });
  }

  if (!txHash) {
    upsertChallenge(store, challenge);
    saveStore(store);
    apply402Headers(res, challenge);
    return res.status(402).json(build402(challenge, "Payment required. Submit X-PAYMENT (or x-stellar-tx-hash) after paying."));
  }

  const verification = await verifyPayment({ txHash, challenge });
  if (!verification.ok) {
    apply402Headers(res, challenge);
    return res.status(402).json({
      ...build402(challenge, "Payment verification failed."),
      verification: { ok: false, reason: verification.reason, txHash, modeTried: PAYMENT_MODE }
    });
  }

  challenge.status = "paid";
  challenge.paidAt = nowIso();
  challenge.txHash = txHash;
  challenge.verificationMode = verification.mode;
  challenge.payer = verification.matches?.[0]?.from || verification.tx?.sourceAccount || null;
  challenge.ledger = verification.tx?.ledger || null;
  upsertChallenge(store, challenge);

  const receipt = {
    receiptId: uid("rcpt"),
    challengeId: challenge.challengeId,
    txHash,
    ledger: verification.tx?.ledger ?? null,
    createdAt: nowIso(),
    paidAt: challenge.paidAt,
    destination: challenge.destination,
    payer: challenge.payer,
    amount: challenge.amount,
    assetCode: challenge.assetCode,
    assetIssuer: challenge.assetIssuer,
    memo: challenge.memo,
    network: challenge.network,
    horizonUrl: challenge.horizonUrl,
    verificationMode: verification.mode,
    contractId: SOROBAN_CONTRACT_ID || null,
    matchedOperations: verification.matches || []
  };
  store.receipts.unshift(receipt);
  saveStore(store);
  applyPaymentResponseHeader(res, receipt);

  return res.json({
    ok: true,
    unlocked: true,
    challengeId: challenge.challengeId,
    txHash,
    report: buildReport(challenge),
    receipt
  });
});

app.get("/api/receipts", (_req, res) => {
  const store = loadStore();
  res.json({
    count: store.receipts.length,
    receipts: store.receipts.slice(0, 50),
    pendingChallenges: store.challenges.filter((c) => c.status !== "paid").slice(0, 20)
  });
});

function buildReport(challenge) {
  return {
    title: "OrbitPay Premium Market Pulse (Demo)",
    generatedAt: nowIso(),
    unlockedBy: {
      challengeId: challenge.challengeId,
      txHash: challenge.txHash,
      verificationMode: challenge.verificationMode || "horizon",
      asset: `${challenge.assetCode}${challenge.assetIssuer ? `:${challenge.assetIssuer}` : ""}`,
      amount: challenge.amount,
      network: challenge.network,
      contractId: SOROBAN_CONTRACT_ID || null
    },
    summary: "This is a protected payload unlocked after on-chain verification on Stellar.",
    data: {
      useCase: "x402-inspired paid API on Stellar (Horizon payments + optional Soroban contract receipts)",
      whyItMatters: [
        "Agents and apps can pay per request without accounts or API keys.",
        "Settlement/proof is verifiable on-chain (Horizon tx or Soroban contract state).",
        "Asset choice lets merchants accept XLM or a stable/tokenized asset."
      ],
      demoMetrics: {
        latencyMs: 42,
        signal: "bullish",
        confidence: 0.93,
        note: "Sample data for hackathon demo; not financial advice."
      }
    }
  };
}

// Return JSON errors cleanly on serverless hosts (Vercel resets the instance otherwise).
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error("OrbitPay request error:", err);
  res.status(500).json({ error: "internal_error", message: "Unexpected server error." });
});

export default app;

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`OrbitPay running on http://localhost:${PORT}`);
    console.log(`Network: ${NETWORK} | Horizon: ${HORIZON_URL}`);
    console.log(`Payment mode: ${PAYMENT_MODE} | Soroban configured: ${sorobanConfigured()}`);
    if (sorobanConfigured()) console.log(`Soroban contract: ${SOROBAN_CONTRACT_ID}`);
    console.log(`Merchant configured: ${Boolean(MERCHANT_PUBLIC_KEY)}`);
    console.log(`Demo payer (testnet convenience): ${demoPayerEnabled() ? demoPayerKeypair.publicKey() : "disabled"}`);
  });
}
