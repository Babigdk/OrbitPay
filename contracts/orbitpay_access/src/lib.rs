#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env, String};

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Merchant,
    Token,
    Price,
    Paid(String),
}

#[derive(Clone)]
#[contracttype]
pub struct Receipt {
    pub buyer: Address,
    pub challenge_id: String,
    pub amount: i128,
    pub ledger: u32,
}

#[contract]
pub struct OrbitPayAccess;

#[contractimpl]
impl OrbitPayAccess {
    /// Initialize the paywall contract.
    /// - `admin`: can be used for future upgrades/admin actions (stored only in this MVP)
    /// - `merchant`: receives payments
    /// - `token`: Stellar Asset Contract (SAC) token address to accept (e.g. native XLM SAC)
    /// - `price`: token amount in stroops (or token smallest unit)
    pub fn init(env: Env, admin: Address, merchant: Address, token: Address, price: i128) {
        if env.storage().instance().has(&DataKey::Admin) {
            panic!("already initialized");
        }
        if price <= 0 {
            panic!("price must be positive");
        }
        admin.require_auth();

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Merchant, &merchant);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Price, &price);
    }

    /// Pay for a challenge/access ticket. Transfers tokens from buyer to merchant
    /// and stores an on-chain receipt for the challenge ID.
    pub fn pay(env: Env, buyer: Address, challenge_id: String) -> Receipt {
        buyer.require_auth();
        if challenge_id.len() == 0 {
            panic!("challenge_id required");
        }

        let paid_key = DataKey::Paid(challenge_id.clone());
        if env.storage().persistent().has(&paid_key) {
            panic!("challenge already paid");
        }

        let merchant: Address = env
            .storage()
            .instance()
            .get(&DataKey::Merchant)
            .expect("not initialized");
        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .expect("not initialized");
        let price: i128 = env
            .storage()
            .instance()
            .get(&DataKey::Price)
            .expect("not initialized");

        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&buyer, &merchant, &price);

        let receipt = Receipt {
            buyer: buyer.clone(),
            challenge_id: challenge_id.clone(),
            amount: price,
            ledger: env.ledger().sequence(),
        };

        env.storage().persistent().set(&paid_key, &receipt);
        // Keep receipt around long enough for demo/judging; can be tuned per network.
        env.storage().persistent().extend_ttl(&paid_key, 50_000, 100_000);

        receipt
    }

    /// Returns true if a challenge has been paid.
    pub fn is_paid(env: Env, challenge_id: String) -> bool {
        env.storage().persistent().has(&DataKey::Paid(challenge_id))
    }

    /// Returns the stored receipt for a challenge, if present.
    pub fn get_receipt(env: Env, challenge_id: String) -> Option<Receipt> {
        env.storage().persistent().get(&DataKey::Paid(challenge_id))
    }

    /// Returns (merchant, token, price).
    pub fn config(env: Env) -> (Address, Address, i128) {
        let merchant: Address = env
            .storage()
            .instance()
            .get(&DataKey::Merchant)
            .expect("not initialized");
        let token: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .expect("not initialized");
        let price: i128 = env
            .storage()
            .instance()
            .get(&DataKey::Price)
            .expect("not initialized");
        (merchant, token, price)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{token, Address, Env, String};

    #[test]
    fn pay_and_check_receipt() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let merchant = Address::generate(&env);
        let buyer = Address::generate(&env);

        let token_admin = Address::generate(&env);
        let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
        let token_id = token_contract.address();
        let token_admin_client = token::StellarAssetClient::new(&env, &token_id);
        let token_client = token::Client::new(&env, &token_id);

        token_admin_client.mint(&buyer, &1000);

        let contract_id = env.register(OrbitPayAccess, ());
        let client = OrbitPayAccessClient::new(&env, &contract_id);
        client.init(&admin, &merchant, &token_id, &100);

        let challenge = String::from_str(&env, "orbitpay:test");
        assert!(!client.is_paid(&challenge));

        let receipt = client.pay(&buyer, &challenge);
        assert_eq!(receipt.amount, 100);
        assert!(client.is_paid(&challenge));
        assert_eq!(token_client.balance(&buyer), 900);
        assert_eq!(token_client.balance(&merchant), 100);
    }
}
