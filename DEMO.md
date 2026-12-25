# OrbitPay Demo Script (2-3 min)

## Goal
Show a working x402-inspired paid API flow on Stellar testnet with both Horizon and Soroban on-chain proof:
1. Request protected resource -> 402 challenge
2. Pay on Stellar testnet (Horizon direct payment OR Soroban contract `pay()`)
3. Retry with tx hash -> unlocked response
4. Show real tx hashes + deployed contract ID

## Prep (before recording)
- `npm install`
- Copy `.env.example` to `.env` (uses deployed contract `CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG`, merchant `GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4`, `PAYMENT_MODE=hybrid`)
- `npm start` and open http://localhost:3000
- Have Varial (formerly Freighter) installed, set to **Testnet**, and funded (or configure `DEMO_PAYER_SECRET_KEY` in `.env` for the no-extension fallback buttons)
- Optional: fund a CLI buyer identity for the Soroban segment:
  `stellar keys generate orbitpay-buyer --network testnet && stellar keys fund orbitpay-buyer --network testnet`

## Recording flow (Horizon mode)
1. **Intro (10s)**
   - "OrbitPay is an x402-inspired paid API demo on Stellar testnet."
2. **Show app/config (15s)**
   - Point to merchant address, Horizon URL, mode (`hybrid`), and deployed Soroban contract ID.
3. **Request protected endpoint (20s)**
   - Click "Request /api/report".
   - Show HTTP 402 challenge JSON (amount, asset, destination, memo, challengeId) and the `PAYMENT-REQUIRED` x402-style header.
4. **Pay on-chain (30-45s)**
   - Click "Pay with Varial".
   - Approve transaction.
   - Show tx hash appears in UI.
5. **Unlock (20s)**
   - App auto-verifies tx hash on Horizon and displays unlocked report.
   - Highlight receipt/challenge match.
6. **Proof (15s)**
   - Open tx link in Stellar Explorer (or show hash clearly).
   - Mention server verifies memo + destination + asset + amount.

## Soroban contract segment (30-45s)
- Show `contracts/orbitpay_access` contract and explain `pay()` + `is_paid()`.
- Show deployed contract ID: `CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG`.
- Copy a fresh `challengeId` from the app, then:
  ```bash
  stellar contract invoke \
    --id CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG \
    --source-account orbitpay-buyer \
    --network testnet \
    -- pay \
    --buyer <BUYER_G...> \
    --challenge_id "<CHALLENGE_ID>"
  ```
- Paste the resulting tx hash into the UI and click **Verify & Unlock Report**.
- Highlight that the server decodes the `pay()` invocation and checks on-chain `is_paid(challenge_id)`.
- Verified example tx: `691448f989e67ad4a48c06384a8f7a245546a04a242b191762517105c5c4fb85`

## Agent client segment (30-45s)
- Show "agents got wallets": run `npm run demo:agent -- --mode soroban` (or `--mode horizon`).
- Point out the printed steps: `402` + `PAYMENT-REQUIRED` header -> agent wallet signs real testnet tx -> retries with `X-PAYMENT` -> `PAYMENT-RESPONSE` + unlocked report. No browser required.
- Verified example txs: Soroban `60f4c012bec81592e8acb9465537f90a15ce5037b30c5f46798c17644d30251f`, Horizon `f6e83ead88f680cefb741322d2d0c8563c1566654a1f6bdfa31fb8653cc5c979`.

## Close (10s)
- "MVP today: direct Horizon payments, a deployed Soroban access contract for on-chain paid-state checks, and an agent client that completes the 402 -> pay -> retry loop independently."
