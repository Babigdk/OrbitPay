import "dotenv/config";
import fs from "fs";
import * as StellarSdk from "@stellar/stellar-sdk";

const HORIZON_URL = process.env.HORIZON_URL || "https://horizon-testnet.stellar.org";
const server = new StellarSdk.Horizon.Server(HORIZON_URL);

async function fundWithFriendbot(publicKey) {
  const url = `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`;
  const res = await fetch(url);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Friendbot funding failed (${res.status}): ${text}`);
  }
  return text;
}

async function main() {
  const keypair = StellarSdk.Keypair.random();
  const publicKey = keypair.publicKey();
  const secretKey = keypair.secret();

  console.log("Creating testnet merchant account...");
  console.log("Public:", publicKey);
  await fundWithFriendbot(publicKey);

  const acct = await server.loadAccount(publicKey);
  const xlmBalance = acct.balances.find((b) => b.asset_type === "native")?.balance || "0";

  const envLines = [
    "PORT=3000",
    "STELLAR_NETWORK=testnet",
    `HORIZON_URL=${HORIZON_URL}`,
    `MERCHANT_PUBLIC_KEY=${publicKey}`,
    `MERCHANT_SECRET_KEY=${secretKey}`,
    "PRICE_AMOUNT=1",
    "PRICE_ASSET=XLM",
    "USDC_ISSUER=",
    "EURC_ISSUER=",
    "CUSTOM_ASSET_CODE=DEMOUSD",
    "CUSTOM_ASSET_ISSUER=",
    "CHALLENGE_TTL_MINUTES=15",
    "",
    "# Payment proof mode: horizon | soroban | hybrid",
    "# Note: this fresh merchant account does NOT match the pre-deployed demo contract's merchant.",
    "# Use PAYMENT_MODE=horizon here, or deploy your own contract with this merchant for Soroban mode.",
    "PAYMENT_MODE=horizon",
    "SOROBAN_RPC_URL=https://soroban-testnet.stellar.org",
    "SOROBAN_CONTRACT_ID=",
    "SOROBAN_TOKEN_CONTRACT_ID=",
    "SOROBAN_PRICE_STROOPS=10000000"
  ];

  const outPath = ".env.generated";
  fs.writeFileSync(outPath, envLines.join("\n") + "\n");

  console.log("\nFunded on testnet.");
  console.log("XLM balance:", xlmBalance);
  console.log(`\nWrote ${outPath} with suggested settings.`);
  console.log("\nNext steps:");
  console.log("1. Copy .env.generated to .env (or merge values)");
  console.log("2. npm install");
  console.log("3. npm start");
  console.log("4. Open http://localhost:3000");
  console.log("\nOptional (Soroban contract mode):");
  console.log("- Build/deploy contracts/orbitpay_access (see contracts/orbitpay_access/README.md)");
  console.log("- Set SOROBAN_CONTRACT_ID and PAYMENT_MODE=soroban (or hybrid)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
