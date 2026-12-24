# OrbitPay Access Contract (Soroban)

A Soroban contract used by the OrbitPay demo to record paid access for a challenge ID.

**Deployed on Stellar testnet:** `CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG`
- Merchant / admin: `GAVZOIEUSXJBLRBTJNDQV2W5B62EOVPSVJLRSOOV6ZPF4GW4VETCDHS4`
- Token: native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- Price: `10000000` stroops (1 XLM)
- WASM hash: `3d45a8566ae16998786f9dec2e238ee985ca6f24938a071d6d1d307b2410e384`
- Deploy tx: `d8c1ead1f04168714990a5e72d78c70f0880c6ec7780f7bcb990434c8e13130a`
- Init tx: `75ccd2757af71a021ab5765f80b5f3737e8593ead58990d276daa051193534ab`

## What it does
- `init(admin, merchant, token, price)` sets config (once, requires admin auth, price > 0)
- `pay(buyer, challenge_id)` transfers `price` tokens from `buyer` to `merchant` and stores a receipt; rejects duplicate challenge IDs
- `is_paid(challenge_id)` returns whether a challenge was paid
- `get_receipt(challenge_id)` returns the stored receipt
- `config()` returns `(merchant, token, price)`

This is an MVP paywall/receipt contract (not a full x402 protocol implementation).

## Prerequisites
- Rust 1.84+ toolchain + `wasm32v1-none` target
- Stellar CLI (`stellar` v30.x); installs via winget: `winget install -e --id Stellar.StellarCLI`
- On Windows: MSVC linker + Windows SDK (for `cargo test`)

```bash
rustup target add wasm32v1-none
```

## Build & test
From this folder:

```bash
cargo test
stellar contract build
```

WASM output:
`target/wasm32v1-none/release/orbitpay_access.wasm`

Inspect the compiled interface:
```bash
stellar contract info interface --wasm target/wasm32v1-none/release/orbitpay_access.wasm
```

## Deploy to Stellar testnet (Stellar CLI 30.x)
Configure an identity (example: `stellar keys generate orbitpay-merchant --network testnet`, then fund with `stellar keys fund orbitpay-merchant --network testnet`), then:

```bash
stellar contract deploy \
  --wasm target/wasm32v1-none/release/orbitpay_access.wasm \
  --source-account orbitpay-merchant \
  --network testnet \
  --alias orbitpay_access
```

Initialize with the native XLM SAC token address and a price of 1 XLM (10,000,000 stroops):

```bash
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

> Note: the native XLM SAC contract ID above is for **testnet**. For mainnet it differs (`stellar contract id asset --asset native --network mainnet`).

Pay for a challenge (from a funded buyer identity):

```bash
stellar contract invoke \
  --id CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG \
  --source-account <BUYER_IDENTITY> \
  --network testnet \
  -- pay \
  --buyer <BUYER_G...> \
  --challenge_id "<CHALLENGE_ID>"
```

Example successful testnet pay tx: `691448f989e67ad4a48c06384a8f7a245546a04a242b191762517105c5c4fb85`

Then paste the resulting transaction hash into the OrbitPay UI and click **Verify & Unlock Report**.

## How OrbitPay (web demo) uses it
The Node.js app can optionally:
- expose the configured contract ID in `/api/config`
- accept a Soroban contract call tx hash as proof
- verify the tx via Soroban RPC (status + decoded `pay` invocation) and confirm `is_paid(challenge_id)` on-chain

Set in `.env`:
- `SOROBAN_CONTRACT_ID=CAV2TQGN4HZQY72RLYAETRG4GME54RPYGV5LMTGZYVNLKXYXVFQLZLJG`
- `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org`
- `PAYMENT_MODE=soroban` (or `hybrid`)
