# OrbitPay (Stellar) — Paid API + Soroban access contract (Full Orbit)

<p align="left">
  <img src="public/logo.svg" alt="OrbitPay logo" width="96" height="96" />
</p>

A runnable hackathon MVP that shows an **x402-inspired "paywall" for an API** on **Stellar testnet**, backed by **real on-chain verification**.

**Public repo:** https://github.com/Babigdk/OrbitPay
**Live Vercel demo:** https://orbitpay-sand.vercel.app

It supports two verification modes (plus `hybrid`, which accepts both):
- **Horizon mode:** verify a direct Stellar payment tx on Horizon (destination, asset, amount, memo)
- **Soroban mode:** verify a Soroban contract `pay(buyer, challenge_id)` tx on Soroban RPC and confirm on-chain contract state (`is_paid(challenge_id)`)

Both modes were verified end-to-end on Stellar testnet. The Soroban access contract is deployed and initialized on testnet (IDs/tx hashes below).

## What it does
- Serves a protected endpoint: `GET /api/report`
- If unpaid, returns **HTTP 402 Payment Required** with x402-style headers (`PAYMENT-REQUIRED` / `X-PAYMENT-REQUIRED`, base64 JSON) and a machine-readable challenge body (asset, amount, destination, memo, challenge ID, contract info)
- Client pays on Stellar testnet and retries with `X-PAYMENT` (base64 JSON containing `txHash` + `challengeId`), or `x-stellar-tx-hash` / `?txHash=`
- Server verifies proof on-chain, replies with `PAYMENT-RESPONSE` header, and unlocks the report
- Includes a simple web UI (`public/index.html`) and an autonomous **agent client** (`scripts/agent-client.js`) that handles the 402 -> pay -> retry loop in one command
- Logs challenges/receipts locally in `data/receipts.json`

## Who it's for
- Developers exploring **agent/payment-gated APIs** (x402-style) on Stellar
- Builders who want a simple pattern for "pay -> verify on-chain -> unlock resource"

## What's real vs mocked (honest)
**Real / working now**
- Stellar testnet integration (Horizon + Soroban RPC)
- Real Horizon payment flow (Varial / Freighter or any wallet -> submit tx -> verify on Horizon)
- Real Soroban contract deployed on testnet (`CAV2TQ...`), `pay()` transfers 1 XLM via the native XLM SAC and records an on-chain receipt
- Server-side Soroban verification: decodes the tx XDR to require `pay()` on the configured contract for the exact challenge ID, checks RPC tx status `SUCCESS`, and simulates `is_paid(challenge_id)`
- 402 challenge + unlock flow, local receipt log, web UI

**MVP / simplified**
- No production auth, rate limiting, or database (JSON file store; ephemeral `/tmp` on Vercel)
- x402-style headers (`PAYMENT-REQUIRED`, `X-PAYMENT`, `PAYMENT-RESPONSE`) follow the *pattern* of x402, not the official x402 wire/protocol spec
- Horizon-mode replay protection is basic (memo/challenge checks + local state)
- Browser "Pay with Varial" uses direct Horizon payment via `@stellar/varial-sdk@7` (the 2026 rename of Freighter, which keeps `window.freighterApi`); Soroban `pay()` is invoked via Stellar CLI / wallet tooling (or the optional testnet Demo Payer), then its tx hash is pasted into the UI
- Optional `DEMO_PAYER_SECRET_KEY` enables one-click testnet demo payments when browser extensions aren't available; it submits real on-chain txs and is disabled on mainnet
- "USDC/EURC" are configurable test assets unless you provide real issuer addresses

## Live testnet proof (Stellar Hacks: Full Orbit)
All of the following are real testnet artifacts:

| Item | Value |
| --- | --- |
| Network | Stellar Testnet (`Test SDF Network ; September 2015`) |
| Merchant / admin | `GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4` |
| Soroban contract ID | `CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG` |
| Native XLM SAC (testnet) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Contract price | `10000000` stroops (1 XLM) |
| WASM hash | `3d45a8566ae16998786f9dec2e238ee985ca6f24938a071d6d1d307b2410e384` |

**Transactions** (view on `https://stellar.expert/explorer/testnet/tx/<hash>`):
- Upload WASM: `92077648398643ea7a7b2fbfa1fe1f0cb5cb6dfb2889d0cf6d70ee087af13d26`
- Deploy contract: `d8c1ead1f04168714990a5e72d78c70f0880c6ec7780f7bcb990434c8e13130a`
- `init()` config: `75ccd2757af71a021ab5765f80b5f3737e8593ead58990d276daa051193534ab`
- Soroban `pay()` #1 (verified unlock): `442d38c8546435ddcbf56869488aba14a736ab4937efb6ffaf5f1b25db37addb`
- Soroban `pay()` #2 (verified unlock): `691448f989e67ad4a48c06384a8f7a245546a04a242b191762517105c5c4fb85`
- Soroban `pay()` #3 (demo-payer unlock): `73f1a0438d9923d74578b37ed24edd1faad04e6b3a6e9fe6b12120999648dc95`
- Horizon direct payment (verified unlock): `ca5e7a992979da30e1aa5380cfcaca0c3da0b60ba4eddcaa03000e64be5daf16`
- Varial browser wallet payment (`Pay with Varial`, verified unlock): `6db2d3a35ad6e87629684ddf489fedcc375c09c477533240b2f79f53f0945475`
- Horizon demo-payer payment (verified unlock): `d9a54255224a61fb4388937242b8d9d68089c69293eb0d58eecf0018c04c3338`
- Agent client Horizon payment (`X-PAYMENT` retry): `f6e83ead88f680cefb741322d2d0c8563c1566654a1f6bdfa31fb8653cc5c979`
- Agent client Soroban `pay()` (`X-PAYMENT` retry): `60f4c012bec81592e8acb9465537f90a15ce5037b30c5f46798c17644d30251f`
- Vercel deployment Horizon unlock: `1982bdc56e5a804c865b40fa9871f461dd233a93639173324650e164be715130`
- Vercel deployment Soroban `pay()` unlock: `5f133c79e55825e27c3136a3afcd5ed698bcd4e9f4fc41ef958ed653691b257b`

## How it runs on Stellar
- **Network:** Stellar Testnet
- **Horizon:** `https://horizon-testnet.stellar.org`
- **Soroban RPC:** `https://soroban-testnet.stellar.org`
- **Contract:** `contracts/orbitpay_access` (deployed at `CAV2TQ...`)

## Repo structure
- `server.js` — Express API, x402-style 402 challenge headers, Horizon/Soroban verification
- `public/index.html` — demo UI (Varial/Freighter SDK + no-extension demo payer + manual tx hash)
- `public/logo.svg` — OrbitPay vector logo (used in UI header and favicon)
- `scripts/agent-client.js` — autonomous agent client (402 -> pay on-chain -> `X-PAYMENT` retry)
- `scripts/demo-setup.js` — creates/funds a fresh testnet merchant account and writes `.env.generated`
- `test/smoke.test.js` — offline API/header test suite (`npm test`)
- `contracts/orbitpay_access/` — Soroban contract (Rust) + contract README
- `data/receipts.json` — local receipt/challenge store (runtime, gitignored)
- `DEMO.md` — demo script
- `AGENTS.md` — run/demo instructions for agents

## Prerequisites
- Node.js 18+ (tested on Node 22 / 26)
- Varial wallet (formerly Freighter; browser extension set to Testnet, for the Horizon browser payment demo)
- Internet access (Horizon/Friendbot/Soroban RPC)

For contract build/deploy (optional — contract is already deployed on testnet):
- Rust 1.84+ + `wasm32v1-none` target
- Stellar CLI (`stellar` v30.x)
- On Windows: Visual Studio Build Tools with MSVC linker + Windows SDK (for `cargo test`)

## Quick start
1. Install deps
   ```bash
   npm install
   ```
2. Configure `.env` (choose one):
   - **A. Use the deployed testnet contract (both Horizon + Soroban work):**
     copy `.env.example` to `.env` and set:
     ```env
     MERCHANT_PUBLIC_KEY=GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4
     PAYMENT_MODE=hybrid
     SOROBAN_CONTRACT_ID=CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG
     ```
   - **B. Fresh Horizon-only merchant:**
     ```bash
     npm run demo:setup
     ```
     Copy `.env.generated` to `.env`. Note: this newly generated merchant does **not** match the pre-deployed contract's merchant, so Soroban mode requires deploying your own contract with that merchant address (see below).
3. Start the server
   ```bash
   npm start
   ```
4. Open http://localhost:3000
5. (Optional) verify locally: `npm test` (offline API/header tests)

### Windows PowerShell note
If `npm` is blocked by execution policy, use:
```powershell
npm.cmd install
npm.cmd run demo:setup
npm.cmd start
```

## Deploy to Vercel (live demo)
The Express app doubles as a Vercel Function (`export default app` in `server.js`); no `vercel.json` is needed.

1. Import https://github.com/Babigdk/OrbitPay into Vercel (or run `vercel link`).
2. Add the same env vars as `.env.example` to Vercel **Production** and **Preview** (never commit secrets). Only `MERCHANT_PUBLIC_KEY` is required; add `SOROBAN_CONTRACT_ID` + `PAYMENT_MODE=hybrid` for Soroban verification, and optionally `DEMO_PAYER_SECRET_KEY` (testnet only, stored as a Vercel Secret) for in-app browser demo payments.
3. Deploy with `vercel --prod` (or Git push to `main` once the repo is connected).

Serverless notes:
- When `VERCEL` is set (or `STATELESS_CHALLENGES=1`), challenge IDs embed their expiry/asset/memo so any function instance can verify a payment without shared filesystem state.
- Receipt logging uses `/tmp/orbitpay-data` on Vercel (ephemeral per instance); `data/receipts.json` is used locally. On-chain proof (Horizon tx / Soroban `is_paid`) is the source of truth in both modes.

## Demo flow (judge-friendly)
1. Open the app and click **Connect Varial / Freighter** (Testnet, funded)
2. Click **Request /api/report** (or it auto-issues a challenge)
3. Server returns `402` with challenge details (amount/asset/memo/destination/challengeId)
4. **Horizon flow:** click **Pay with Varial** -> app submits tx and retries with tx hash -> server verifies on Horizon and returns the unlocked report + receipt
5. **Soroban flow:** copy the `challengeId` from the 402 response, invoke contract `pay()` for it (CLI below), paste the Soroban tx hash into the UI, click **Verify & Unlock Report** -> server verifies contract call + `is_paid` on-chain

### Paying without Varial / Freighter (in-app / WebView browsers)
Browser extensions don't run inside OpenCode's in-app browser. Three ways to demo without a wallet extension:
1. **Demo Payer buttons** (easiest): set `DEMO_PAYER_SECRET_KEY` in `.env` to a funded **testnet** keypair, restart the server, then click **Pay with Demo Payer (testnet)** or **Pay via Contract (demo)**. The server submits a real on-chain Horizon payment or Soroban `pay()` call and the UI still verifies the resulting tx hash through `/api/report`. Disabled automatically on mainnet; no secret is committed.
2. **CLI payment + manual tx hash:** request a challenge, copy `challengeId` and `memo`, submit a payment via Stellar CLI / any wallet, then paste the tx hash into the UI.
3. **Use a regular browser:** open `http://localhost:3000` in Chrome/Edge/Firefox with [Varial](https://varialwallet.com/) (formerly Freighter) installed and set to Testnet.

Example testnet demo payer setup (optional):
```bash
stellar keys generate demo-payer --network testnet
stellar keys fund demo-payer --network testnet
stellar keys secret demo-payer   # paste into DEMO_PAYER_SECRET_KEY in .env (gitignored)
```

### Autonomous agent client (one command, no browser)
`scripts/agent-client.js` demonstrates the "agents got wallets" track: it fetches `/api/report`, decodes the `PAYMENT-REQUIRED` header, submits a real testnet payment (Horizon or Soroban `pay()`) from `AGENT_SECRET_KEY`, retries with `X-PAYMENT`, and prints the decoded `PAYMENT-RESPONSE` + report.

```bash
# Set AGENT_SECRET_KEY (or reuse DEMO_PAYER_SECRET_KEY) in .env, then:
npm run demo:agent -- --mode auto       # Soroban pay() for 1 XLM, otherwise Horizon
npm run demo:agent -- --mode horizon    # force direct Horizon payment
npm run demo:agent -- --mode soroban    # force Soroban contract pay()
```
Refuses mainnet. No secret is committed.

## Soroban contract (included & deployed)
The contract lives in `contracts/orbitpay_access/`.

### Contract features
- `init(admin, merchant, token, price)` — one-time config with auth
- `pay(buyer, challenge_id)` — transfers `price` tokens from `buyer` to `merchant`, stores `Receipt`, rejects duplicate challenge IDs
- `is_paid(challenge_id)` — returns whether a challenge was paid
- `get_receipt(challenge_id)` — returns the stored receipt
- `config()` — returns `(merchant, token, price)`

### Build/test contract
```bash
cd contracts/orbitpay_access
cargo test
stellar contract build
```
WASM output:
`contracts/orbitpay_access/target/wasm32v1-none/release/orbitpay_access.wasm`

The exact WASM deployed on testnet (SHA-256 `3d45a8566ae16998786f9dec2e238ee985ca6f24938a071d6d1d307b2410e384`) is also committed at `contracts/orbitpay_access/artifacts/orbitpay_access.wasm` so judges can reproduce the hash.

On Windows, `cargo test` requires MSVC `link.exe` and Windows SDK libs in PATH (e.g. run from a "Developer Command Prompt for VS"). `stellar contract build` handles WASM via `wasm32v1-none`.

### Deploy + initialize your own instance
```bash
stellar keys generate orbitpay-merchant --network testnet
stellar keys fund orbitpay-merchant --network testnet
stellar contract deploy \
  --wasm target/wasm32v1-none/release/orbitpay_access.wasm \
  --source-account orbitpay-merchant \
  --network testnet \
  --alias orbitpay_access

stellar contract invoke \
  --id orbitpay_access \
  --source-account orbitpay-merchant \
  --network testnet \
  -- init \
  --admin <ADMIN_G...> \
  --merchant <MERCHANT_G...> \
  --token CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC \
  --price 10000000
```
> The native XLM SAC contract ID above is for **testnet**; mainnet differs. Verify with `stellar contract id asset --asset native --network testnet`.

Then set `SOROBAN_CONTRACT_ID` and `PAYMENT_MODE=soroban` (or `hybrid`) in `.env`.

### Pay a challenge via Soroban CLI (reproducible end-to-end check)
```bash
# 1. Get a challenge ID from the running app
curl -X POST http://localhost:3000/api/challenge -H "Content-Type: application/json" -d '{}'

# 2. Invoke pay() from a funded buyer identity
stellar contract invoke \
  --id CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG \
  --source-account orbitpay-buyer \
  --network testnet \
  -- pay \
  --buyer <BUYER_G...> \
  --challenge_id "<CHALLENGE_ID>"

# 3. Unlock with the resulting tx hash
curl "http://localhost:3000/api/report?challengeId=<CHALLENGE_ID>&txHash=<SOROBAN_TX_HASH>"
```
See `contracts/orbitpay_access/README.md` for more CLI examples.

## How Soroban verification works in this app
When `PAYMENT_MODE=soroban` (or `hybrid` with a Soroban tx hash):
1. Server looks up tx on Soroban RPC (`getTransaction`) and requires status `SUCCESS`
2. Decodes the tx envelope and requires an `invoke_contract` call to `SOROBAN_CONTRACT_ID` with function `pay` and the exact active `challenge_id` as the second argument
3. Simulates contract read `is_paid(challenge_id)`
4. Unlocks only if contract state returns `true`

This proves both the submitted transaction and the resulting on-chain access state.

## Environment variables
See `.env.example` for full list. Key ones:

- `PORT=3000`
- `STELLAR_NETWORK=testnet`
- `HORIZON_URL=https://horizon-testnet.stellar.org`
- `MERCHANT_PUBLIC_KEY=G...`
- `PRICE_AMOUNT=1`
- `PRICE_ASSET=XLM` (`XLM`, `USDC`, `EURC`, `CUSTOM`)
- `USDC_ISSUER=...` / `EURC_ISSUER=...` / `CUSTOM_ASSET_ISSUER=...` (for non-XLM)
- `PAYMENT_MODE=horizon|soroban|hybrid`
- `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org`
- `SOROBAN_CONTRACT_ID=...` (required for soroban mode)
- `SOROBAN_PRICE_STROOPS=10000000`
- `DEMO_PAYER_SECRET_KEY=` (optional, testnet only — enables one-click demo payments when Varial/Freighter isn't available)
- `AGENT_SECRET_KEY=` (optional, testnet only — wallet used by `npm run demo:agent`; falls back to `DEMO_PAYER_SECRET_KEY`)

## API (for agents / programmatic clients)
### `GET /api/report`
- No proof: returns `402` with challenge JSON **and** x402-style headers:
  - `PAYMENT-REQUIRED` / `X-PAYMENT-REQUIRED`: base64 JSON `{ x402Version: 1, scheme, network, resource, accepts: [{ scheme, network, amount, asset, payTo, memo, challengeId, maxTimeoutSeconds, extra }] }`
  - `X-ORBITPAY-CHALLENGE-ID`, `X-ORBITPAY-NETWORK`
- With proof:
  - header `X-PAYMENT: <base64 JSON { txHash, challengeId, ... }>` (or plain tx hash)
  - or header `x-stellar-tx-hash: <hash>`, or query `?txHash=<hash>`
  - optional `?challengeId=<id>` or `X-ORBITPAY-CHALLENGE-ID` (also readable from `X-PAYMENT.challengeId`)
- On success: `PAYMENT-RESPONSE` header (base64 JSON with `success`, `txHash`, `verificationMode`, `explorerUrl`) and `X-ORBITPAY-VERIFICATION-MODE`

### `POST /api/challenge`
Creates a fresh challenge (useful for agents/tests)

### `GET /api/config`
Returns server config, accepted assets, and contract mode settings

### `GET /api/receipts`
Returns local challenge/receipt log

## Moving to mainnet (not done in this demo)
The code reads all network settings from `.env`. For mainnet you would need to:
- set `STELLAR_NETWORK=mainnet`, `HORIZON_URL=https://horizon-mainnet.stellar.org`, `SOROBAN_RPC_URL=https://soroban-mainnet.stellar.org`
- use the mainnet native XLM SAC ID (verify with `stellar contract id asset --asset native --network mainnet`), deploy+init a fresh contract, and point `SOROBAN_CONTRACT_ID` at it
- leave `DEMO_PAYER_SECRET_KEY` / `AGENT_SECRET_KEY` unset on mainnet (demo payer is auto-disabled; the agent client refuses mainnet)
- replace the JSON receipt store with a real database and add auth/rate limiting before production use

## Troubleshooting
- **Varial/Freighter not detected:** install [Varial](https://varialwallet.com/) in a normal desktop browser, refresh, and set the wallet to Testnet; in in-app browsers use the Demo Payer buttons instead
- **`Payment failed: Not Found` with Varial:** Varial defaults to `PUBLIC` (mainnet). Click the network selector in Varial, switch to **TESTNET**, fund your testnet account with Friendbot (`https://friendbot.stellar.org?addr=<YOUR_G...>`), then reconnect and retry. The UI now warns you before submitting if the wallet isn't on TESTNET.
- **`op_no_trust`:** wallet must trust the asset issuer for non-XLM assets
- **Payment verification failed:** confirm network=testnet, memo matches, amount/asset/destination match
- **Soroban mode fails:** set `SOROBAN_CONTRACT_ID`, ensure tx hash is a Soroban `pay()` tx for the active challenge, and contract `is_paid(challenge_id)` is true
- **Windows npm blocked:** use `npm.cmd`
- **`cargo test` linker error:** install Windows SDK + MSVC Build Tools and use a VS Developer Command Prompt

## Hackathon checklist
- [x] Open-source repo structure
- [x] Clear README with run instructions
- [x] Runs on Stellar testnet
- [x] On-chain proof via real Horizon + Soroban tx hashes
- [x] Soroban contract built, tested, deployed, initialized, and verified end-to-end (contract ID above)
- [x] Honest "unfinished/mocked" notes
