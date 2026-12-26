# AGENTS.md (Run / Demo Instructions)

## Project
OrbitPay — x402-inspired paid API demo on Stellar testnet, with a deployed Soroban access-contract verification path.

## Live deployment
- Vercel production demo: `https://orbitpay-sand.vercel.app` (Express app served as a Vercel Function; env vars configured in Vercel, no secrets in repo)

## Live testnet artifacts
- Merchant / admin: `GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4`
- Soroban contract ID: `CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG`
- Verified Soroban `pay()` tx: `691448f989e67ad4a48c06384a8f7a245546a04a242b191762517105c5c4fb85`
- Verified Horizon payment tx: `ca5e7a992979da30e1aa5380cfcaca0c3da0b60ba4eddcaa03000e64be5daf16`
- Verified Varial browser wallet Horizon payment tx (`Pay with Varial`): `6db2d3a35ad6e87629684ddf489fedcc375c09c477533240b2f79f53f0945475`
- Verified demo-payer Horizon tx: `d9a54255224a61fb4388937242b8d9d68089c69293eb0d58eecf0018c04c3338`
- Verified demo-payer Soroban tx: `73f1a0438d9923d74578b37ed24edd1faad04e6b3a6e9fe6b12120999648dc95`
- Verified agent-client Horizon tx (`X-PAYMENT`): `f6e83ead88f680cefb741322d2d0c8563c1566654a1f6bdfa31fb8653cc5c979`
- Verified agent-client Soroban tx (`X-PAYMENT`): `60f4c012bec81592e8acb9465537f90a15ce5037b30c5f46798c17644d30251f`
- Verified Vercel deployment Horizon unlock: `1982bdc56e5a804c865b40fa9871f461dd233a93639173324650e164be715130`
- Verified Vercel deployment Soroban `pay()` unlock: `5f133c79e55825e27c3136a3afcd5ed698bcd4e9f4fc41ef958ed653691b257b`

## Quick run (both Horizon + Soroban enabled, recommended)
1. Install deps:
   - `npm install` (or `npm.cmd install` on Windows PowerShell if script execution is blocked)
2. Copy `.env.example` to `.env` (it includes the deployed testnet contract ID and merchant public key):
   - `PAYMENT_MODE=hybrid`
   - `MERCHANT_PUBLIC_KEY=GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4`
   - `SOROBAN_CONTRACT_ID=CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG`
3. Start server:
   - `npm start` (or `npm.cmd start`)
4. Open `http://localhost:3000`

### Fresh Horizon-only merchant
- `npm run demo:setup` creates a new funded testnet merchant and writes `.env.generated`.
- Copy `.env.generated` to `.env`. That new merchant does **not** match the pre-deployed contract; deploy your own contract with that merchant if you want Soroban mode.

## Demo (Horizon mode)
1. Connect Varial / Freighter (Testnet, funded), or skip wallet and use the Demo Payer buttons below
2. Click `Request /api/report` (returns 402 challenge)
3. Click `Pay with Varial` (or `Pay with Demo Payer (testnet)` / `Pay via Contract (demo)`)
4. App retries with tx hash and unlocks the report
5. Use the tx hash / explorer link as Stellar proof

### No-extension fallback (in-app/WebView browsers)
- Extensions don't run in in-app browsers. Set `DEMO_PAYER_SECRET_KEY` to a funded **testnet** keypair in `.env` (gitignored, disabled on mainnet) and restart the server.
- UI shows `Pay with Demo Payer (testnet)` (real Horizon payment) and `Pay via Contract (demo)` (real Soroban `pay()` call). Both still verify through `/api/report`.
- Alternatively, use a normal Chrome/Edge/Firefox browser with Varial (formerly Freighter) installed and set to Testnet, or paste a CLI-generated tx hash manually.

### Agent client & tests
- `npm test` runs offline API/header smoke tests (`node --test test/*.test.js`; uses a temp `DATA_DIR`, no network needed).
- `npm.cmd run demo:agent -- --mode horizon|soroban|auto` runs the autonomous 402 -> on-chain pay -> `X-PAYMENT` retry flow using `AGENT_SECRET_KEY` (or `DEMO_PAYER_SECRET_KEY`) from `.env`. Refuses mainnet.
- 402 responses include `PAYMENT-REQUIRED` / `X-PAYMENT-REQUIRED` (base64 JSON); unlocked responses include `PAYMENT-RESPONSE`.

## Soroban contract mode
### Build/test contract
- Requires Rust 1.84+ + `wasm32v1-none` + Stellar CLI (`stellar`) + MSVC linker/Windows SDK on Windows
- From `contracts/orbitpay_access`:
  - `cargo test` (run in a VS Developer Command Prompt on Windows)
  - `stellar contract build`

### Deploy/init (your own instance)
- Follow `contracts/orbitpay_access/README.md`
- Set in `.env`:
  - `SOROBAN_CONTRACT_ID=<deployed contract id>`
  - `PAYMENT_MODE=soroban` (or `hybrid`)
  - `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org`

### Verify in app
- Get a `challengeId` from `POST /api/challenge` or the 402 response
- Invoke contract `pay(buyer, challenge_id)` for that challenge (via `stellar contract invoke` or wallet tooling)
- Paste the resulting Soroban tx hash into the UI and click `Verify & Unlock Report`
- Server verifies tx status, decoded `pay()` invocation (contract ID + challenge ID), and `is_paid(challenge_id)` on-chain

## Notes
- No secrets committed. Use `.env` locally.
- `data/receipts.json` is local demo state.
- If a non-XLM asset is selected, payer wallet must trust the configured testnet issuer.
