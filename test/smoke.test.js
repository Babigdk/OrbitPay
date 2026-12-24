import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const MERCHANT = "GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4";
const CONTRACT = "CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG";

const dataDir = mkdtempSync(path.join(tmpdir(), "orbitpay-test-"));
const child = spawn(process.execPath, ["server.js"], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR: dataDir,
    PAYMENT_MODE: "hybrid",
    MERCHANT_PUBLIC_KEY: MERCHANT,
    SOROBAN_CONTRACT_ID: CONTRACT,
    DEMO_PAYER_SECRET_KEY: "",
    STELLAR_NETWORK: "testnet"
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let serverOutput = "";
child.stdout.on("data", (d) => { serverOutput += d.toString(); });
child.stderr.on("data", (d) => { serverOutput += d.toString(); });

function decodeHeader(value) {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
}

test.before(async () => {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server did not start: ${serverOutput}`);
});

test.after(async () => {
  child.kill("SIGTERM");
  await new Promise((r) => child.once("exit", r));
  rmSync(dataDir, { recursive: true, force: true });
});

test("health and config report the configured hybrid testnet setup", async () => {
  const health = await (await fetch(`${BASE}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.network, "testnet");
  assert.equal(health.paymentMode, "hybrid");
  assert.equal(health.merchantConfigured, true);
  assert.equal(health.sorobanConfigured, true);

  const config = await (await fetch(`${BASE}/api/config`)).json();
  assert.equal(config.merchantPublicKey, MERCHANT);
  assert.equal(config.contract.id, CONTRACT);
  assert.equal(config.demoPayer.enabled, false);
});

test("GET /api/report returns 402 with x402-style machine-readable headers", async () => {
  const res = await fetch(`${BASE}/api/report`);
  assert.equal(res.status, 402);

  const body = await res.json();
  assert.equal(body.error, "payment_required");
  assert.equal(body.payment.challengeId, res.headers.get("x-orbitpay-challenge-id"));
  assert.match(body.payment.memo, /^orbitpay:[0-9a-f]{8}$/);

  const requiredHeader = res.headers.get("payment-required");
  const xRequiredHeader = res.headers.get("x-payment-required");
  assert.ok(requiredHeader);
  assert.equal(requiredHeader, xRequiredHeader);

  const requirement = decodeHeader(requiredHeader);
  assert.equal(requirement.x402Version, 1);
  assert.equal(requirement.scheme, "stellar-payment");
  assert.equal(requirement.network, "testnet");
  assert.equal(requirement.accepts.length, 1);
  const accept = requirement.accepts[0];
  assert.equal(accept.challengeId, body.payment.challengeId);
  assert.equal(accept.payTo, MERCHANT);
  assert.equal(accept.memo, body.payment.memo);
  assert.equal(accept.asset.code, "XLM");
  assert.equal(accept.asset.type, "native");
  assert.equal(accept.extra.contractId, CONTRACT);
  assert.ok(accept.maxTimeoutSeconds > 0);
});

test("challenge can be routed via X-PAYMENT header without leaking the report", async () => {
  const created = await fetch(`${BASE}/api/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ asset: "XLM" })
  });
  assert.equal(created.status, 201);
  const { challenge } = await created.json();
  assert.equal(challenge.destination, MERCHANT);
  assert.equal(challenge.status, "pending");

  // An X-PAYMENT header with the challenge ID only (no proof) must still return 402.
  const res = await fetch(`${BASE}/api/report`, {
    headers: {
      "X-PAYMENT": Buffer.from(JSON.stringify({
        x402Version: 1,
        scheme: "stellar-payment",
        challengeId: challenge.challengeId
      })).toString("base64")
    }
  });
  assert.equal(res.status, 402);
  assert.equal(res.headers.get("x-orbitpay-challenge-id"), challenge.challengeId);
  const body = await res.json();
  assert.equal(body.unlocked, undefined);
  assert.equal(body.payment.challengeId, challenge.challengeId);

  const receipts = await (await fetch(`${BASE}/api/receipts`)).json();
  assert.equal(receipts.count, 0);
  assert.ok(receipts.pendingChallenges.some((c) => c.challengeId === challenge.challengeId));
});
