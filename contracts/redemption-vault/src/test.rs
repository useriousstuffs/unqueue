#![cfg(test)]
//! Tests for the redemption vault.
//!
//! The vault deploys real `epoch-receipt` contracts from the compiled
//! `epoch_receipt.wasm`, so build the Wasm before running tests:
//! `stellar contract build` (or `cargo build -p epoch-receipt --target wasm32v1-none --release`).
//!
//! Every invariant in `docs/ARCHITECTURE.md` §8 has a named test here; the test
//! names carry the invariant number where practical. Most tests use
//! `mock_all_auths`; `single_auth_*` tests exercise real authorization trees with
//! `env.mock_auths` so nested token transfers are checked without blanket mocks.

extern crate std;

use std::panic::{catch_unwind, AssertUnwindSafe};

use soroban_sdk::testutils::{
    Address as _, ContractEvents, Events as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke,
};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{contractclient, Address, Bytes, BytesN, Env, Event, IntoVal, String};

use crate::events;
use crate::{Config, EpochStatus, Error, Nav, RedemptionVault, RedemptionVaultClient};

const EPOCH_RECEIPT_WASM: &[u8] =
    include_bytes!("../../../target/wasm32v1-none/release/epoch_receipt.wasm");

/// Start timestamp for every test (2027-01-15 08:00:00 UTC).
const T0: u64 = 1_800_000_000;
const HOUR: u64 = 3_600;
const DAY: u64 = 86_400;
/// 10^7: both mock assets use 7 decimals.
const UNIT: i128 = 10_000_000;
/// NAV of 1.00 USDC per whole RWA unit.
const NAV_1: i128 = UNIT;
const CUT_OFF: u64 = T0 + HOUR;

/// Test-only view of the receipt's Unqueue-specific entrypoints.
#[allow(dead_code)]
#[contractclient(name = "ReceiptViewClient")]
pub trait ReceiptViews {
    fn vault(env: Env) -> Address;
    fn epoch(env: Env) -> u64;
    fn total_supply(env: Env) -> i128;
}

// ------------------------------------------------------------------- harness

struct H {
    env: Env,
    admin: Address,
    agent: Address,
    redemption: Address,
    rwa: Address,
    usdc: Address,
    vault: Address,
    wasm: BytesN<32>,
}

fn new_env() -> Env {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    env
}

fn valid_config(
    admin: Address,
    agent: Address,
    redemption: Address,
    rwa: Address,
    usdc: Address,
    wasm: BytesN<32>,
) -> Config {
    Config {
        admin,
        issuer_agent: agent,
        redemption_account: redemption,
        rwa,
        usdc,
        receipt_wasm: wasm,
        rwa_decimals: 7,
        usdc_decimals: 7,
        max_nav_age: DAY,
        max_nav_step_bps: 1_000,  // 10% per attestation
        max_funding_gap_bps: 500, // 5% below NAV at funding
    }
}

impl H {
    fn new() -> Self {
        let env = new_env();
        let rwa_issuer = Address::generate(&env);
        let rwa_sac = env.register_stellar_asset_contract_v2(rwa_issuer.clone());
        // A gated classic asset: required, revocable, clawback-enabled.
        rwa_sac.issuer().set_flag(IssuerFlags::RequiredFlag);
        rwa_sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        rwa_sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
        let rwa = rwa_sac.address();

        let usdc_issuer = Address::generate(&env);
        let usdc_sac = env.register_stellar_asset_contract_v2(usdc_issuer.clone());
        let usdc = usdc_sac.address();

        let admin = Address::generate(&env);
        let agent = Address::generate(&env);
        let redemption = Address::generate(&env);
        let wasm = env
            .deployer()
            .upload_contract_wasm(Bytes::from_slice(&env, EPOCH_RECEIPT_WASM));
        let cfg = valid_config(
            admin.clone(),
            agent.clone(),
            redemption.clone(),
            rwa.clone(),
            usdc.clone(),
            wasm.clone(),
        );
        let vault = env.register(RedemptionVault, (cfg,));

        let rwa_admin = StellarAssetClient::new(&env, &rwa);
        rwa_admin.set_authorized(&vault, &true);
        rwa_admin.set_authorized(&redemption, &true);
        // Plenty of mock USDC for the issuer agent's redemption payouts.
        StellarAssetClient::new(&env, &usdc).mint(&agent, &(1_000_000 * UNIT));

        Self {
            env,
            admin,
            agent,
            redemption,
            rwa,
            usdc,
            vault,
            wasm,
        }
    }

    fn vault(&self) -> RedemptionVaultClient<'static> {
        RedemptionVaultClient::new(&self.env, &self.vault)
    }

    fn rwa_admin(&self) -> StellarAssetClient<'static> {
        StellarAssetClient::new(&self.env, &self.rwa)
    }

    fn rwa_token(&self) -> TokenClient<'static> {
        TokenClient::new(&self.env, &self.rwa)
    }

    fn usdc_admin(&self) -> StellarAssetClient<'static> {
        StellarAssetClient::new(&self.env, &self.usdc)
    }

    fn usdc_token(&self) -> TokenClient<'static> {
        TokenClient::new(&self.env, &self.usdc)
    }

    fn receipt_addr(&self, id: u64) -> Address {
        self.vault().receipt(&id)
    }

    fn receipt(&self, id: u64) -> TokenClient<'static> {
        TokenClient::new(&self.env, &self.receipt_addr(id))
    }

    /// Outstanding receipt supply of an epoch (`epoch-receipt.total_supply`).
    fn receipt_supply(&self, id: u64) -> i128 {
        ReceiptViewClient::new(&self.env, &self.receipt_addr(id)).total_supply()
    }

    /// Create an issuer-authorized holder funded with `amount` RWA base units.
    fn holder(&self, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        if amount > 0 {
            self.rwa_admin().set_authorized(&who, &true);
            self.rwa_admin().mint(&who, &amount);
        }
        who
    }

    /// Create an issuer-authorized holder with no RWA yet.
    fn empty_holder(&self) -> Address {
        let who = Address::generate(&self.env);
        self.rwa_admin().set_authorized(&who, &true);
        who
    }

    fn open(&self, cut_off: u64, cap: i128) -> u64 {
        self.vault().open_epoch(&cut_off, &cap)
    }

    fn advance(&self, to: u64) {
        self.env.ledger().set_timestamp(to);
    }

    fn attest(&self, value: i128) {
        let now = self.env.ledger().timestamp();
        self.vault().attest_nav(&value, &now);
    }

    /// Open an epoch, let `holder` deposit `units`, then advance to the cutoff and
    /// close it. The ledger timestamp is `CUT_OFF` when this returns.
    fn closed_epoch_with(&self, units: i128) -> (u64, Address) {
        let id = self.open(CUT_OFF, units.max(1));
        let who = self.holder(units);
        self.vault().request(&who, &units);
        self.advance(CUT_OFF);
        self.vault().close_epoch(&id);
        (id, who)
    }

    /// Close + attest 1.00 NAV + fund with `payout`.
    fn funded_epoch(&self, units: i128, payout: i128) -> (u64, Address) {
        let (id, who) = self.closed_epoch_with(units);
        self.attest(NAV_1);
        self.vault().fund_epoch(&id, &payout);
        (id, who)
    }

    fn events_of(&self, contract: &Address) -> ContractEvents {
        self.env.events().all().filter_by_contract(contract)
    }
}

// --------------------------------------------------------------- constructor

#[test]
fn constructor_stores_config_and_initial_state() {
    let h = H::new();
    let v = h.vault();
    let cfg = v.config();
    assert_eq!(cfg.admin, h.admin);
    assert_eq!(cfg.issuer_agent, h.agent);
    assert_eq!(cfg.redemption_account, h.redemption);
    assert_eq!(cfg.rwa, h.rwa);
    assert_eq!(cfg.usdc, h.usdc);
    assert_eq!(cfg.receipt_wasm, h.wasm);
    assert_eq!(cfg.rwa_decimals, 7);
    assert_eq!(cfg.usdc_decimals, 7);
    assert_eq!(cfg.max_nav_age, DAY);
    assert_eq!(cfg.max_nav_step_bps, 1_000);
    assert_eq!(cfg.max_funding_gap_bps, 500);

    assert!(!v.paused());
    assert_eq!(v.nav(), None);
    assert_eq!(v.open_epoch_id(), None);
    assert_eq!(v.next_epoch_id(), 1);
    assert_eq!(v.unfunded_units(), 0);
    assert_eq!(v.rwa_balance(), 0);
    assert_eq!(v.usdc_balance(), 0);
    assert_eq!(v.funding_floor(&1), None);
    assert_eq!(v.try_epoch(&1), Err(Ok(Error::EpochNotFound.into())));
    assert_eq!(v.try_receipt(&1), Err(Ok(Error::EpochNotFound.into())));
}

/// Deploys the vault with `cfg` and reports whether the constructor accepted it.
fn constructor_accepts(env: &Env, cfg: Config) -> bool {
    catch_unwind(AssertUnwindSafe(|| {
        env.register(RedemptionVault, (cfg,));
    }))
    .is_ok()
}

/// A valid config plus extra generated addresses for ad-hoc token experiments.
fn fresh_config_parts(env: &Env) -> Config {
    let a = Address::generate(env);
    let b = Address::generate(env);
    let rwa = env.register_stellar_asset_contract_v2(a).address();
    let usdc = env.register_stellar_asset_contract_v2(b).address();
    let wasm = env
        .deployer()
        .upload_contract_wasm(Bytes::from_slice(env, EPOCH_RECEIPT_WASM));
    valid_config(
        Address::generate(env),
        Address::generate(env),
        Address::generate(env),
        rwa,
        usdc,
        wasm,
    )
}

#[test]
fn constructor_accepts_valid_config() {
    let env = new_env();
    let base = fresh_config_parts(&env);
    assert!(constructor_accepts(&env, base));
}

#[test]
fn constructor_rejects_invalid_limits() {
    let env = new_env();
    let base = fresh_config_parts(&env);

    let mut c = base.clone();
    c.max_nav_age = 0;
    assert!(!constructor_accepts(&env, c));

    let mut c = base.clone();
    c.max_nav_step_bps = 10_001;
    assert!(!constructor_accepts(&env, c));

    let mut c = base.clone();
    c.max_funding_gap_bps = 10_000;
    assert!(!constructor_accepts(&env, c));

    // Boundary values are accepted.
    let mut c = base.clone();
    c.max_nav_step_bps = 10_000;
    c.max_funding_gap_bps = 9_999;
    assert!(constructor_accepts(&env, c));
}

#[test]
fn constructor_rejects_same_admin_and_agent() {
    let env = new_env();
    let base = fresh_config_parts(&env);
    let mut c = base.clone();
    c.issuer_agent = c.admin.clone();
    assert!(!constructor_accepts(&env, c));
}

#[test]
fn constructor_rejects_same_assets() {
    let env = new_env();
    let base = fresh_config_parts(&env);
    let mut c = base.clone();
    c.usdc = c.rwa.clone();
    assert!(!constructor_accepts(&env, c));
}

#[test]
fn constructor_rejects_decimal_mismatch_and_range() {
    let env = new_env();
    let base = fresh_config_parts(&env);

    let mut c = base.clone();
    c.rwa_decimals = 6; // token has 7
    assert!(!constructor_accepts(&env, c));

    let mut c = base.clone();
    c.usdc_decimals = 8; // token has 7
    assert!(!constructor_accepts(&env, c));

    let mut c = base.clone();
    c.rwa_decimals = 19; // above MAX_DECIMALS
    assert!(!constructor_accepts(&env, c));
}

#[test]
fn constructor_rejects_redemption_account_equal_to_vault() {
    let env = new_env();
    let base = fresh_config_parts(&env);
    let vault_addr = Address::generate(&env);
    let mut c = base.clone();
    c.redemption_account = vault_addr.clone();
    let ok = catch_unwind(AssertUnwindSafe(|| {
        env.register_at(&vault_addr, RedemptionVault, (c,));
    }))
    .is_ok();
    assert!(!ok);
}

// ------------------------------------------------------------- open / deploy

#[test]
fn open_epoch_deploys_receipt_with_expected_metadata() {
    let h = H::new();
    let v = h.vault();
    let cap = 500 * UNIT;
    let id = h.open(CUT_OFF, cap);
    assert_eq!(id, 1);
    assert_eq!(v.open_epoch_id(), Some(1));
    assert_eq!(v.next_epoch_id(), 2);

    let ep = v.epoch(&id);
    assert_eq!(ep.id, 1);
    assert_eq!(ep.status, EpochStatus::Open);
    assert_eq!(ep.cut_off, CUT_OFF);
    assert_eq!(ep.cap, cap);
    assert_eq!(ep.total_units, 0);
    assert_eq!(ep.opened_at, T0);
    assert_eq!(ep.closed_at, None);
    assert_eq!(ep.payout, 0);
    assert_eq!(ep.nav_used, 0);
    assert_eq!(ep.nav_as_of, 0);
    assert_eq!(ep.funded_at, None);
    assert_eq!(ep.claimed_units, 0);
    assert_eq!(ep.claimed_usdc, 0);
    assert_eq!(ep.settled_at, None);

    // The test SACs wrap classic asset code "aaa", so the receipt name and
    // symbol derive from that symbol.
    let r_addr = h.receipt_addr(id);
    let r = h.receipt(id);
    assert_eq!(r.decimals(), 7);
    assert_eq!(r.name(), String::from_str(&h.env, "Unqueue aaa Receipt #1"));
    assert_eq!(r.symbol(), String::from_str(&h.env, "uaaa-1"));

    // Unqueue-specific receipt views.
    let rv = ReceiptViewClient::new(&h.env, &r_addr);
    assert_eq!(rv.vault(), h.vault);
    assert_eq!(rv.epoch(), 1);
    assert_eq!(rv.total_supply(), 0);
}

#[test]
fn open_epoch_emits_event() {
    let h = H::new();
    // Predict the deterministic receipt address without invoking the vault, so the
    // event assertion can run while `open_epoch` is still the last invocation.
    let salt = {
        let mut salt = [0u8; 32];
        salt[0] = b'U';
        salt[1] = b'N';
        salt[2] = b'Q';
        salt[3] = b'1';
        salt[4..12].copy_from_slice(&1u64.to_be_bytes());
        BytesN::from_array(&h.env, &salt)
    };
    let expected_receipt = h
        .env
        .deployer()
        .with_address(h.vault.clone(), salt)
        .deployed_address();
    let id = h.open(CUT_OFF, 10 * UNIT);
    assert_eq!(
        h.events_of(&h.vault),
        [events::EpochOpened {
            epoch_id: 1,
            receipt: expected_receipt.clone(),
            cut_off: CUT_OFF,
            cap: 10 * UNIT,
        }
        .to_xdr(&h.env, &h.vault)]
    );
    assert_eq!(id, 1);
    assert_eq!(h.receipt_addr(id), expected_receipt);
}

#[test]
fn receipt_addresses_are_deterministic() {
    let h1 = H::new();
    let id1 = h1.open(CUT_OFF, UNIT);
    let r1 = h1.receipt_addr(id1);

    let h2 = H::new();
    let id2 = h2.open(CUT_OFF, UNIT);
    let r2 = h2.receipt_addr(id2);

    // Same vault address, same Wasm hash, same salt => same receipt address.
    assert_eq!(h1.vault, h2.vault);
    assert_eq!(r1, r2);
    assert_eq!(id1, id2);
}

#[test]
fn open_epoch_rejects_bad_arguments_and_double_open() {
    let h = H::new();
    let v = h.vault();

    assert_eq!(
        v.try_open_epoch(&T0, &UNIT),
        Err(Ok(Error::InvalidCutOff.into()))
    );
    assert_eq!(
        v.try_open_epoch(&(T0 - 1), &UNIT),
        Err(Ok(Error::InvalidCutOff.into()))
    );
    assert_eq!(
        v.try_open_epoch(&CUT_OFF, &0),
        Err(Ok(Error::InvalidCap.into()))
    );
    assert_eq!(
        v.try_open_epoch(&CUT_OFF, &-5),
        Err(Ok(Error::InvalidCap.into()))
    );

    let _id = h.open(CUT_OFF, UNIT);
    // A second epoch cannot open while the first is still live.
    assert_eq!(
        v.try_open_epoch(&(CUT_OFF + HOUR), &UNIT),
        Err(Ok(Error::EpochStillOpen.into()))
    );
    assert_eq!(v.next_epoch_id(), 2);
}

#[test]
fn open_epoch_rejects_when_paused() {
    let h = H::new();
    let v = h.vault();
    v.pause();
    assert_eq!(
        v.try_open_epoch(&CUT_OFF, &UNIT),
        Err(Ok(Error::Paused.into()))
    );
    v.unpause();
    let id = h.open(CUT_OFF, UNIT);
    assert_eq!(id, 1);
}

#[test]
fn open_epoch_auto_closes_expired_epoch() {
    let h = H::new();
    let v = h.vault();
    let first = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(5 * UNIT);
    v.request(&who, &(5 * UNIT));

    // The expired epoch is auto-closed when the next one opens.
    h.advance(CUT_OFF + 10);
    let second = h.open(CUT_OFF + HOUR, 20 * UNIT);
    assert_eq!(second, 2);
    let ep1 = v.epoch(&first);
    assert_eq!(ep1.status, EpochStatus::Closed);
    assert_eq!(ep1.closed_at, Some(CUT_OFF + 10));
    assert_eq!(v.open_epoch_id(), Some(2));
    assert_eq!(v.unfunded_units(), 5 * UNIT);
    // The first epoch's RWA stays in the vault until it is funded.
    assert_eq!(v.rwa_balance(), 5 * UNIT);
    // Its receipts still exist and are independent from epoch 2's.
    assert_ne!(h.receipt_addr(1), h.receipt_addr(2));
    assert_eq!(h.receipt(1).balance(&who), 5 * UNIT);
    assert_eq!(h.receipt(2).balance(&who), 0);

    // Requests now go to epoch 2.
    let who2 = h.holder(3 * UNIT);
    v.request(&who2, &(3 * UNIT));
    assert_eq!(v.epoch(&2).total_units, 3 * UNIT);
    assert_eq!(h.receipt(2).balance(&who2), 3 * UNIT);
    assert_eq!(v.unfunded_units(), 8 * UNIT);
}

#[test]
fn open_epoch_auto_close_settles_empty_expired_epoch() {
    let h = H::new();
    let v = h.vault();
    let first = h.open(CUT_OFF, 10 * UNIT);
    h.advance(CUT_OFF);
    let second = h.open(CUT_OFF + HOUR, 10 * UNIT);
    assert_eq!(second, 2);
    let ep1 = v.epoch(&first);
    assert_eq!(ep1.status, EpochStatus::Settled);
    assert_eq!(ep1.settled_at, Some(CUT_OFF));
    assert_eq!(v.open_epoch_id(), Some(2));
}

// ------------------------------------------------------------------- holders

#[test]
fn request_moves_rwa_and_mints_receipts_one_to_one() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 100 * UNIT);
    let who = h.holder(250 * UNIT);

    v.request(&who, &(100 * UNIT));

    assert_eq!(h.rwa_token().balance(&who), 150 * UNIT);
    assert_eq!(h.rwa_token().balance(&h.vault), 100 * UNIT);
    assert_eq!(v.rwa_balance(), 100 * UNIT);
    assert_eq!(v.unfunded_units(), 100 * UNIT);
    let ep = v.epoch(&id);
    assert_eq!(ep.total_units, 100 * UNIT);
    assert_eq!(ep.status, EpochStatus::Open);

    let r = h.receipt(id);
    assert_eq!(r.balance(&who), 100 * UNIT);
    assert_eq!(h.receipt_supply(id), 100 * UNIT);
}

#[test]
fn request_accumulates_across_holders() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 100 * UNIT);
    let a = h.holder(80 * UNIT);
    let b = h.holder(40 * UNIT);

    v.request(&a, &(30 * UNIT));
    v.request(&b, &(40 * UNIT));
    v.request(&a, &(10 * UNIT));

    let ep = v.epoch(&id);
    assert_eq!(ep.total_units, 80 * UNIT);
    let r = h.receipt(id);
    assert_eq!(r.balance(&a), 40 * UNIT);
    assert_eq!(r.balance(&b), 40 * UNIT);
    assert_eq!(h.receipt_supply(id), 80 * UNIT);
    assert_eq!(v.unfunded_units(), 80 * UNIT);
    assert_eq!(h.rwa_token().balance(&h.vault), 80 * UNIT);
}

#[test]
fn request_emits_event() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 100 * UNIT);
    let who = h.holder(10 * UNIT);
    v.request(&who, &(10 * UNIT));
    assert_eq!(
        h.events_of(&h.vault),
        [events::Requested {
            epoch_id: id,
            owner: who.clone(),
            amount: 10 * UNIT,
        }
        .to_xdr(&h.env, &h.vault)]
    );
}

#[test]
fn request_respects_cap_exactly() {
    let h = H::new();
    let v = h.vault();
    let _id = h.open(CUT_OFF, 100 * UNIT);
    let who = h.holder(200 * UNIT);

    v.request(&who, &(60 * UNIT));
    assert_eq!(
        v.try_request(&who, &(40 * UNIT + 1)),
        Err(Ok(Error::CapExceeded.into()))
    );
    // Exactly reaching the cap is allowed.
    v.request(&who, &(40 * UNIT));
    assert_eq!(v.epoch(&1).total_units, 100 * UNIT);
    assert_eq!(v.try_request(&who, &1), Err(Ok(Error::CapExceeded.into())));
}

#[test]
fn request_rejects_non_positive_amounts() {
    let h = H::new();
    let v = h.vault();
    let _id = h.open(CUT_OFF, 100 * UNIT);
    let who = h.holder(10 * UNIT);

    assert_eq!(
        v.try_request(&who, &0),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(
        v.try_request(&who, &-1),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(v.epoch(&1).total_units, 0);
}

#[test]
fn request_requires_an_open_epoch() {
    let h = H::new();
    let v = h.vault();
    let who = h.holder(10 * UNIT);
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::EpochNotOpen.into()))
    );

    // Once the epoch is closed, requests fail too.
    let _id = h.open(CUT_OFF, 10 * UNIT);
    h.advance(CUT_OFF);
    v.close_epoch(&1);
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::EpochNotOpen.into()))
    );
}

#[test]
fn request_rejects_at_and_after_cutoff() {
    let h = H::new();
    let v = h.vault();
    let _id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(100 * UNIT);

    // One second before cutoff is still fine.
    h.advance(CUT_OFF - 1);
    v.request(&who, &UNIT);

    // Exactly at cutoff the request is refused even before close_epoch is called.
    h.advance(CUT_OFF);
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::CutOffPassed.into()))
    );
    // And after cutoff passes.
    h.advance(CUT_OFF + 500);
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::CutOffPassed.into()))
    );
}

#[test]
fn request_rejects_when_vault_is_not_authorized() {
    let h = H::new();
    let v = h.vault();
    let _id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(10 * UNIT);

    h.rwa_admin().set_authorized(&h.vault, &false);
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::RwaNotAuthorized.into()))
    );
    // Nothing moved and no receipts were minted.
    assert_eq!(h.receipt_supply(1), 0);
    assert_eq!(h.rwa_token().balance(&who), 10 * UNIT);
    assert_eq!(v.epoch(&1).total_units, 0);

    // Re-authorizing resumes deposits.
    h.rwa_admin().set_authorized(&h.vault, &true);
    v.request(&who, &UNIT);
    assert_eq!(h.receipt(1).balance(&who), UNIT);
}

#[test]
fn request_fails_while_paused() {
    let h = H::new();
    let v = h.vault();
    let _id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(10 * UNIT);

    v.pause();
    assert!(v.paused());
    assert_eq!(v.try_request(&who, &UNIT), Err(Ok(Error::Paused.into())));
    v.unpause();
    assert!(!v.paused());
    v.request(&who, &UNIT);
    assert_eq!(h.receipt(1).balance(&who), UNIT);
}

// ------------------------------------------------------------- close / open

#[test]
fn close_epoch_is_rejected_before_cutoff_and_for_missing_epochs() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(UNIT);
    v.request(&who, &UNIT);

    assert_eq!(
        v.try_close_epoch(&id),
        Err(Ok(Error::EpochStillOpen.into()))
    );
    assert_eq!(v.try_close_epoch(&99), Err(Ok(Error::EpochNotFound.into())));
    h.advance(CUT_OFF - 1);
    assert_eq!(
        v.try_close_epoch(&id),
        Err(Ok(Error::EpochStillOpen.into()))
    );
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Closed);
    assert_eq!(ep.closed_at, Some(CUT_OFF));
    assert_eq!(v.open_epoch_id(), None);
    // Closing again is rejected.
    assert_eq!(v.try_close_epoch(&id), Err(Ok(Error::EpochNotOpen.into())));
}

#[test]
fn close_zero_unit_epoch_settles_immediately() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 10 * UNIT);
    assert_eq!(v.unfunded_units(), 0);

    h.advance(CUT_OFF);
    v.close_epoch(&id);
    // Events of the last invocation: epoch_closed then epoch_settled.
    assert_eq!(
        h.events_of(&h.vault),
        [
            events::EpochClosed {
                epoch_id: id,
                total_units: 0,
            }
            .to_xdr(&h.env, &h.vault),
            events::EpochSettled {
                epoch_id: id,
                total_units: 0,
                payout: 0,
                claimed_usdc: 0,
            }
            .to_xdr(&h.env, &h.vault),
        ]
    );
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Settled);
    assert_eq!(ep.closed_at, Some(CUT_OFF));
    assert_eq!(ep.settled_at, Some(CUT_OFF));
    assert_eq!(ep.total_units, 0);
    assert_eq!(ep.payout, 0);
    assert_eq!(v.open_epoch_id(), None);
    assert_eq!(v.unfunded_units(), 0);

    // A zero-unit epoch can never be funded.
    h.attest(NAV_1);
    assert_eq!(
        v.try_fund_epoch(&id, &1),
        Err(Ok(Error::EpochNotClosed.into()))
    );
}

// ----------------------------------------------------------------------- NAV

#[test]
fn first_nav_attestation_rules() {
    let h = H::new();
    let v = h.vault();

    assert_eq!(
        v.try_attest_nav(&0, &T0),
        Err(Ok(Error::NavNotPositive.into()))
    );
    assert_eq!(
        v.try_attest_nav(&-UNIT, &T0),
        Err(Ok(Error::NavNotPositive.into()))
    );
    assert_eq!(
        v.try_attest_nav(&NAV_1, &(T0 + 1)),
        Err(Ok(Error::NavInFuture.into()))
    );
    assert_eq!(
        v.try_attest_nav(&NAV_1, &(T0 - DAY - 1)),
        Err(Ok(Error::NavStale.into()))
    );
    assert_eq!(v.nav(), None);

    // The very first attestation has no step limit, but must not be in the future
    // and must be within max_nav_age.
    v.attest_nav(&(2 * NAV_1), &(T0 - DAY));
    assert_eq!(
        h.events_of(&h.vault),
        [events::NavAttested {
            value: 2 * NAV_1,
            as_of: T0 - DAY,
        }
        .to_xdr(&h.env, &h.vault)]
    );
    assert_eq!(
        v.nav(),
        Some(Nav {
            value: 2 * NAV_1,
            as_of: T0 - DAY
        })
    );
}

#[test]
fn nav_must_advance_in_time_and_value_within_step_limit() {
    let h = H::new();
    let v = h.vault();
    let t = T0 - 100;
    v.attest_nav(&NAV_1, &t);

    // Same or older timestamp is rejected.
    assert_eq!(
        v.try_attest_nav(&NAV_1, &t),
        Err(Ok(Error::NavNotAdvancing.into()))
    );
    assert_eq!(
        v.try_attest_nav(&(NAV_1 + 1), &(t - 1)),
        Err(Ok(Error::NavNotAdvancing.into()))
    );
    // NAV may not decrease.
    assert_eq!(
        v.try_attest_nav(&(NAV_1 - 1), &(t + 1)),
        Err(Ok(Error::NavDecrease.into()))
    );
    // Upward step is capped at 10% of 1.00 = 0.10.
    assert_eq!(
        v.try_attest_nav(&(NAV_1 + NAV_1 / 10 + 1), &(t + 1)),
        Err(Ok(Error::NavStepTooLarge.into()))
    );
    // The exact ceiling is accepted.
    v.attest_nav(&(NAV_1 + NAV_1 / 10), &(t + 1));
    assert_eq!(v.nav().unwrap().value, NAV_1 + NAV_1 / 10);

    // Flat NAV is allowed as long as as_of strictly advances.
    v.attest_nav(&(NAV_1 + NAV_1 / 10), &(t + 2));
    assert_eq!(v.nav().unwrap().as_of, t + 2);
}

#[test]
fn nav_step_rounds_down() {
    let h = H::new();
    let v = h.vault();
    let t = T0 - 100;
    // prev = 1_000_000_001, 10% step = floor(100_000_000.1) = 100_000_000.
    let prev = 1_000_000_001i128;
    v.attest_nav(&prev, &t);
    assert_eq!(
        v.try_attest_nav(&(prev + 100_000_001), &(t + 1)),
        Err(Ok(Error::NavStepTooLarge.into()))
    );
    v.attest_nav(&(prev + 100_000_000), &(t + 1));
    assert_eq!(v.nav().unwrap().value, prev + 100_000_000);
}

// ------------------------------------------------------------------- funding

#[test]
fn funding_floor_view_and_rounding() {
    // total_units = 21 base units, NAV = 1.00 per whole unit (10^7 base units):
    // expected = floor(21 * 1e7 / 1e7) = 21; floor(21 * 9500 / 10000) = 19.95 -> ceil 20.
    let h = H::new();
    let v = h.vault();
    let (id, _who) = h.closed_epoch_with(21);
    v.attest_nav(&NAV_1, &T0);

    let f = v.funding_floor(&id).unwrap();
    assert_eq!(f.expected, 21);
    assert_eq!(f.min_payout, 20);
    assert_eq!(f.nav_used, NAV_1);
    assert_eq!(f.nav_as_of, T0);
    assert!(f.nav_fresh);

    // One below the floor is rejected; the floor itself is accepted.
    assert_eq!(
        v.try_fund_epoch(&id, &19),
        Err(Ok(Error::PayoutBelowFloor.into()))
    );
    v.fund_epoch(&id, &20);
    assert_eq!(v.epoch(&id).payout, 20);

    // Once stale, the view reports nav_fresh = false and funding fails.
    let h2 = H::new();
    let (id2, _) = h2.closed_epoch_with(21);
    h2.attest(NAV_1);
    h2.advance(CUT_OFF + DAY);
    assert!(h2.vault().funding_floor(&id2).unwrap().nav_fresh);
    h2.advance(CUT_OFF + DAY + 1);
    assert!(!h2.vault().funding_floor(&id2).unwrap().nav_fresh);
    assert_eq!(
        h2.vault().try_fund_epoch(&id2, &20),
        Err(Ok(Error::NavStale.into()))
    );
}

#[test]
fn funding_floor_ceil_edge_cases() {
    // expected = 1, gap 5%: 0.95 -> ceil 1.
    let h = H::new();
    let v = h.vault();
    let (id, _) = h.closed_epoch_with(10);
    v.attest_nav(&1_000_000, &T0); // 0.1 USDC per whole unit => expected = 1
    let f = v.funding_floor(&id).unwrap();
    assert_eq!(f.expected, 1);
    assert_eq!(f.min_payout, 1);
    assert_eq!(
        v.try_fund_epoch(&id, &0),
        Err(Ok(Error::InvalidAmount.into()))
    );
    v.fund_epoch(&id, &1);
    assert_eq!(v.epoch(&id).payout, 1);

    // expected = 0 (dust): the floor is 0 and any positive amount funds.
    let h = H::new();
    let v = h.vault();
    let (id, _) = h.closed_epoch_with(1);
    v.attest_nav(&1, &T0); // floor(1 * 1 / 1e7) = 0
    let f = v.funding_floor(&id).unwrap();
    assert_eq!(f.expected, 0);
    assert_eq!(f.min_payout, 0);
    assert_eq!(
        v.try_fund_epoch(&id, &-1),
        Err(Ok(Error::InvalidAmount.into()))
    );
    v.fund_epoch(&id, &1);
    assert_eq!(v.epoch(&id).payout, 1);

    // Gap of 0 bps: the floor equals expected exactly.
    let h = H::new();
    let v = h.vault();
    v.set_limits(&DAY, &1_000, &0);
    let (id, _) = h.closed_epoch_with(3);
    v.attest_nav(&NAV_1, &T0); // expected = 3
    let f = v.funding_floor(&id).unwrap();
    assert_eq!(f.min_payout, 3);
    assert_eq!(
        v.try_fund_epoch(&id, &2),
        Err(Ok(Error::PayoutBelowFloor.into()))
    );
    v.fund_epoch(&id, &3);
    assert_eq!(v.epoch(&id).payout, 3);
}

#[test]
fn fund_epoch_moves_rwa_and_usdc_and_records_payout() {
    let h = H::new();
    let v = h.vault();
    let units = 100 * UNIT;
    let (id, _who) = h.closed_epoch_with(units);
    let payout = 98 * UNIT; // 2% below par, above the 5% floor
    let agent_usdc_before = h.usdc_token().balance(&h.agent);

    let t_fund = CUT_OFF + 50;
    h.advance(t_fund);
    v.attest_nav(&NAV_1, &t_fund);
    v.fund_epoch(&id, &payout);
    // Funding event (must be read before any view call).
    assert_eq!(
        h.events_of(&h.vault),
        [events::EpochFunded {
            epoch_id: id,
            total_units: units,
            payout,
            nav_used: NAV_1,
            nav_as_of: t_fund,
        }
        .to_xdr(&h.env, &h.vault)]
    );

    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Funded);
    assert_eq!(ep.payout, payout);
    assert_eq!(ep.nav_used, NAV_1);
    assert_eq!(ep.nav_as_of, t_fund);
    assert_eq!(ep.funded_at, Some(t_fund));
    assert_eq!(ep.claimed_units, 0);
    assert_eq!(ep.claimed_usdc, 0);

    // RWA moved vault -> redemption account; unfunded units released.
    assert_eq!(h.rwa_token().balance(&h.vault), 0);
    assert_eq!(h.rwa_token().balance(&h.redemption), units);
    assert_eq!(v.rwa_balance(), 0);
    assert_eq!(v.unfunded_units(), 0);

    // USDC moved issuer agent -> vault.
    assert_eq!(h.usdc_token().balance(&h.agent), agent_usdc_before - payout);
    assert_eq!(h.usdc_token().balance(&h.vault), payout);
    assert_eq!(v.usdc_balance(), payout);

    // Second funding attempt is rejected.
    assert_eq!(
        v.try_fund_epoch(&id, &payout),
        Err(Ok(Error::EpochNotClosed.into()))
    );
}

#[test]
fn fund_epoch_accepts_amount_above_floor_and_above_nav() {
    let h = H::new();
    let v = h.vault();
    let (id, _) = h.closed_epoch_with(10 * UNIT);
    h.attest(NAV_1);
    // Paying 10% above NAV is allowed; the whole amount is the payout.
    let payout = 11 * UNIT;
    v.fund_epoch(&id, &payout);
    let ep = v.epoch(&id);
    assert_eq!(ep.payout, payout);
    assert_eq!(v.usdc_balance(), payout);
}

#[test]
fn fund_epoch_requires_closed_epoch_and_fresh_nav() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(5 * UNIT);
    v.request(&who, &(5 * UNIT));

    // Still open.
    h.attest(NAV_1);
    assert_eq!(
        v.try_fund_epoch(&id, &(5 * UNIT)),
        Err(Ok(Error::EpochNotClosed.into()))
    );

    // Closed, but no NAV yet.
    let h2 = H::new();
    let (id2, _) = h2.closed_epoch_with(5 * UNIT);
    assert_eq!(
        h2.vault().try_fund_epoch(&id2, &5),
        Err(Ok(Error::NavMissing.into()))
    );
    assert_eq!(h2.vault().funding_floor(&id2), None);

    // Closed with an attestation that goes stale before funding.
    let h3 = H::new();
    let (id3, _) = h3.closed_epoch_with(5 * UNIT);
    h3.attest(NAV_1); // as_of = CUT_OFF
    let stale_at = CUT_OFF + DAY + 1;
    h3.advance(stale_at);
    assert_eq!(
        h3.vault().try_fund_epoch(&id3, &5),
        Err(Ok(Error::NavStale.into()))
    );
    // A fresh attestation at 10% higher (the step cap) lets funding proceed.
    h3.vault().attest_nav(&(NAV_1 + NAV_1 / 10), &stale_at);
    let f = h3.vault().funding_floor(&id3).unwrap();
    // 5 whole units at 1.10 = 5.50 USDC expected; floor = ceil(5.50 * 0.95) = 5.225.
    assert_eq!(f.nav_used, NAV_1 + NAV_1 / 10);
    assert_eq!(f.expected, 55_000_000);
    assert_eq!(f.min_payout, 52_250_000);
    h3.vault().fund_epoch(&id3, &f.min_payout);
    assert_eq!(h3.vault().epoch(&id3).status, EpochStatus::Funded);

    // Nonexistent epoch.
    assert_eq!(
        h3.vault().try_fund_epoch(&99, &1),
        Err(Ok(Error::EpochNotFound.into()))
    );
}

#[test]
fn fund_epoch_requires_authorized_vault() {
    let h = H::new();
    let v = h.vault();
    let (id, _) = h.closed_epoch_with(10 * UNIT);
    h.attest(NAV_1);
    h.rwa_admin().set_authorized(&h.vault, &false);
    assert_eq!(
        v.try_fund_epoch(&id, &(10 * UNIT)),
        Err(Ok(Error::RwaNotAuthorized.into()))
    );
    // State is rolled back: still Closed, no USDC pulled.
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Closed);
    assert_eq!(ep.payout, 0);
    assert_eq!(v.usdc_balance(), 0);
    // Re-authorize and fund.
    h.rwa_admin().set_authorized(&h.vault, &true);
    v.fund_epoch(&id, &(10 * UNIT));
    assert_eq!(v.epoch(&id).status, EpochStatus::Funded);
}

#[test]
fn paused_vault_still_closes_attests_funds_and_claims() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(10 * UNIT);
    v.request(&who, &(10 * UNIT));
    v.pause();

    // Close is permissionless and unaffected by pause.
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    // Attestation, funding and claims still work while paused.
    v.attest_nav(&NAV_1, &CUT_OFF);
    v.fund_epoch(&id, &(10 * UNIT));
    let out = v.claim(&who, &id);
    assert_eq!(out, 10 * UNIT);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);

    // Opening stays blocked until unpause.
    assert_eq!(
        v.try_open_epoch(&(CUT_OFF + HOUR), &UNIT),
        Err(Ok(Error::Paused.into()))
    );
    v.unpause();
    let id2 = h.open(CUT_OFF + HOUR, UNIT);
    assert_eq!(id2, 2);
}

// --------------------------------------------------------------------- claims

#[test]
fn claim_splits_payout_and_last_claimer_takes_dust() {
    // Three holders with 1 unit each, total_units = 3, payout = 100:
    // 33, 33, 34 in claim order A, B, C.
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 3);
    let a = h.holder(1);
    let b = h.holder(1);
    let c = h.holder(1);
    v.request(&a, &1);
    v.request(&b, &1);
    v.request(&c, &1);
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF); // expected 3, floor 3; paying 100 is above the floor
    v.fund_epoch(&id, &100);

    assert_eq!(v.claim(&a, &id), 33);
    let after_a = v.epoch(&id);
    assert_eq!(after_a.status, EpochStatus::Funded);
    assert_eq!(after_a.claimed_units, 1);
    assert_eq!(after_a.claimed_usdc, 33);
    assert_eq!(h.receipt(id).balance(&a), 0);
    assert_eq!(h.usdc_token().balance(&a), 33);

    assert_eq!(v.claim(&b, &id), 33);
    assert_eq!(v.epoch(&id).claimed_usdc, 66);
    assert_eq!(h.usdc_token().balance(&b), 33);

    assert_eq!(v.claim(&c, &id), 34);
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Settled);
    assert_eq!(ep.settled_at, Some(CUT_OFF));
    assert_eq!(ep.claimed_units, 3);
    assert_eq!(ep.claimed_usdc, 100);
    assert_eq!(h.usdc_token().balance(&c), 34);
    assert_eq!(h.receipt_supply(id), 0);
    assert_eq!(v.usdc_balance(), 0);
    // Sum of claims equals payout.
    assert_eq!(
        h.usdc_token().balance(&a) + h.usdc_token().balance(&b) + h.usdc_token().balance(&c),
        100
    );
}

#[test]
fn claim_rounding_depends_on_order_last_holder_gets_remainder() {
    // A has 1 unit, B has 2 units, total = 3, payout = 100.
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 3);
    let a = h.holder(1);
    let b = h.holder(2);
    v.request(&a, &1);
    v.request(&b, &2);
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF);
    v.fund_epoch(&id, &100);

    // B claims first: floor(2 * 100 / 3) = 66. A (last) gets 34.
    assert_eq!(v.claim(&b, &id), 66);
    assert_eq!(v.claim(&a, &id), 34);
    assert_eq!(v.epoch(&id).claimed_usdc, 100);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
}

#[test]
fn claim_after_receipt_transfer_pays_the_new_holder() {
    // Depositor transfers part of the receipts to an LP before claiming:
    // unrestricted transfer, no issuer involvement.
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 10 * UNIT);
    let depositor = h.holder(10 * UNIT);
    let lp = h.empty_holder();
    v.request(&depositor, &(10 * UNIT));
    let r = h.receipt(id);
    r.transfer(&depositor, &lp, &(4 * UNIT));
    assert_eq!(r.balance(&depositor), 6 * UNIT);
    assert_eq!(r.balance(&lp), 4 * UNIT);

    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF);
    v.fund_epoch(&id, &(100 * UNIT));

    assert_eq!(v.claim(&lp, &id), 40 * UNIT);
    assert_eq!(v.claim(&depositor, &id), 60 * UNIT);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
}

#[test]
fn claim_rejects_nothing_to_claim_and_double_claims() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(10 * UNIT);
    let stranger = h.empty_holder();
    v.request(&who, &(10 * UNIT));

    // Not funded yet.
    assert_eq!(
        v.try_claim(&who, &id),
        Err(Ok(Error::EpochNotFunded.into()))
    );
    // Nonexistent epoch.
    assert_eq!(v.try_claim(&who, &99), Err(Ok(Error::EpochNotFound.into())));

    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF);
    v.fund_epoch(&id, &(10 * UNIT));

    // Zero receipts.
    assert_eq!(
        v.try_claim(&stranger, &id),
        Err(Ok(Error::NothingToClaim.into()))
    );
    // Valid claim, then a second claim by the same holder (epoch is Settled now).
    assert_eq!(v.claim(&who, &id), 10 * UNIT);
    assert_eq!(
        v.try_claim(&who, &id),
        Err(Ok(Error::EpochNotFunded.into()))
    );
}

#[test]
fn claim_zero_payout_for_tiny_share_still_burns_receipts() {
    // total = 3, payout = 2: first holder's floor(2/3) = 0; last holder gets 2.
    // expected at this NAV is 0, so paying 2 is above the floor.
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 3);
    let a = h.holder(1);
    let b = h.holder(2);
    v.request(&a, &1);
    v.request(&b, &2);
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&1_000_000, &CUT_OFF);
    v.fund_epoch(&id, &2);

    let out = v.claim(&a, &id);
    assert_eq!(out, 0);
    let ep = v.epoch(&id);
    assert_eq!(ep.claimed_units, 1);
    assert_eq!(ep.claimed_usdc, 0);
    assert_eq!(ep.status, EpochStatus::Funded);
    assert_eq!(h.receipt(id).balance(&a), 0);
    assert_eq!(h.usdc_token().balance(&a), 0);
    assert_eq!(v.usdc_balance(), 2);

    assert_eq!(v.claim(&b, &id), 2);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
    assert_eq!(v.epoch(&id).claimed_usdc, 2);
    assert_eq!(v.usdc_balance(), 0);
}

#[test]
fn claim_is_not_blocked_by_issuer_freeze_after_funding() {
    let h = H::new();
    let v = h.vault();
    let (id, who) = h.funded_epoch(10 * UNIT, 10 * UNIT);

    // Issuer freezes the vault after funding: the RWA is already gone, the
    // claim pays from USDC held by the vault.
    h.rwa_admin().set_authorized(&h.vault, &false);
    assert_eq!(v.claim(&who, &id), 10 * UNIT);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
    assert_eq!(h.usdc_token().balance(&who), 10 * UNIT);
}

#[test]
fn claim_emits_events_including_settled_on_last_claim() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 2 * UNIT);
    let a = h.holder(UNIT);
    let b = h.holder(UNIT);
    v.request(&a, &UNIT);
    v.request(&b, &UNIT);
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF);
    v.fund_epoch(&id, &(2 * UNIT));

    let paid = v.claim(&a, &id);
    assert_eq!(paid, UNIT);
    assert_eq!(
        h.events_of(&h.vault),
        [events::Claimed {
            epoch_id: id,
            holder: a.clone(),
            units: UNIT,
            usdc: UNIT,
        }
        .to_xdr(&h.env, &h.vault)]
    );

    let paid = v.claim(&b, &id);
    assert_eq!(paid, UNIT);
    let evs = h.events_of(&h.vault);
    assert_eq!(evs.events().len(), 2);
    assert_eq!(
        evs,
        [
            events::Claimed {
                epoch_id: id,
                holder: b.clone(),
                units: UNIT,
                usdc: UNIT,
            }
            .to_xdr(&h.env, &h.vault),
            events::EpochSettled {
                epoch_id: id,
                total_units: 2 * UNIT,
                payout: 2 * UNIT,
                claimed_usdc: 2 * UNIT,
            }
            .to_xdr(&h.env, &h.vault),
        ]
    );
}

// ------------------------------------------------------- self-burn / settle

#[test]
fn self_burned_receipts_forfeit_claim_and_last_holder_gets_remainder() {
    // A, B, C each 1 unit. B self-burns. A claims floor(1*100/3) = 33; C is the
    // last holder (units == supply == 1) and receives 100 - 33 = 67, which
    // includes B's forfeited share.
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 3);
    let a = h.holder(1);
    let b = h.holder(1);
    let c = h.holder(1);
    v.request(&a, &1);
    v.request(&b, &1);
    v.request(&c, &1);
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF);
    v.fund_epoch(&id, &100);

    h.receipt(id).burn(&b, &1);
    assert_eq!(h.receipt_supply(id), 2);

    assert_eq!(v.claim(&a, &id), 33);
    assert_eq!(v.claim(&c, &id), 67);
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Settled);
    assert_eq!(ep.claimed_units, 2);
    assert_eq!(ep.claimed_usdc, 100);
    assert_eq!(h.usdc_token().balance(&b), 0);
    assert_eq!(v.usdc_balance(), 0);
}

#[test]
fn full_self_burn_leaves_usdc_in_vault_and_sync_settled_closes_it() {
    let h = H::new();
    let v = h.vault();
    let (id, who) = h.funded_epoch(3, 100);
    let r = h.receipt(id);

    // While receipts are outstanding, sync_settled is rejected.
    assert_eq!(
        v.try_sync_settled(&id),
        Err(Ok(Error::ReceiptsOutstanding.into()))
    );
    // sync_settled on an epoch that is not Funded is rejected.
    let h2 = H::new();
    let id2 = h2.open(CUT_OFF, UNIT);
    assert_eq!(
        h2.vault().try_sync_settled(&id2),
        Err(Ok(Error::EpochNotFunded.into()))
    );

    r.burn(&who, &3);
    assert_eq!(h.receipt_supply(id), 0);
    // Claiming with no receipts fails; the epoch is still Funded until synced.
    assert_eq!(
        v.try_claim(&who, &id),
        Err(Ok(Error::NothingToClaim.into()))
    );
    assert_eq!(v.epoch(&id).status, EpochStatus::Funded);

    let t = CUT_OFF + 123;
    h.advance(t);
    v.sync_settled(&id);
    assert_eq!(
        h.events_of(&h.vault),
        [events::EpochSettled {
            epoch_id: id,
            total_units: 3,
            payout: 100,
            claimed_usdc: 0,
        }
        .to_xdr(&h.env, &h.vault)]
    );
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Settled);
    assert_eq!(ep.settled_at, Some(t));
    assert_eq!(ep.claimed_usdc, 0);
    assert_eq!(ep.payout, 100);
    assert_eq!(v.usdc_balance(), 100);
    // Syncing again is rejected.
    assert_eq!(
        v.try_sync_settled(&id),
        Err(Ok(Error::EpochNotFunded.into()))
    );
}

// --------------------------------------------------------- clawback / freeze

#[test]
fn clawback_shortfall_blocks_requests_opening_and_funding_until_restored() {
    let h = H::new();
    let v = h.vault();
    let id = h.open(CUT_OFF, 20 * UNIT);
    let who = h.holder(20 * UNIT);
    v.request(&who, &(10 * UNIT));
    assert_eq!(v.rwa_balance(), 10 * UNIT);
    assert_eq!(v.unfunded_units(), 10 * UNIT);

    // Issuer claws back 1 base unit from the vault: now under-collateralized.
    h.rwa_admin().clawback(&h.vault, &1);
    assert_eq!(v.rwa_balance(), 10 * UNIT - 1);

    // New requests fail.
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::RwaShortfall.into()))
    );
    assert_eq!(v.epoch(&id).total_units, 10 * UNIT);

    // Closing still works, but funding fails.
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&NAV_1, &CUT_OFF);
    let floor = v.funding_floor(&id).unwrap().min_payout;
    assert_eq!(floor, 95 * UNIT / 10); // 10 RWA units at 1.00, ceil(10 * 0.95) = 9.5
    assert_eq!(
        v.try_fund_epoch(&id, &floor),
        Err(Ok(Error::RwaShortfall.into()))
    );

    // Opening a new epoch fails while the shortfall persists.
    assert_eq!(
        v.try_open_epoch(&(CUT_OFF + HOUR), &UNIT),
        Err(Ok(Error::RwaShortfall.into()))
    );
    // No state was lost by the failed attempts.
    assert_eq!(v.epoch(&id).status, EpochStatus::Closed);
    assert_eq!(h.rwa_token().balance(&h.vault), 10 * UNIT - 1);

    // Restoring the missing unit clears the shortfall.
    h.rwa_admin().mint(&h.vault, &1);
    assert_eq!(v.rwa_balance(), 10 * UNIT);
    v.fund_epoch(&id, &floor);
    let ep = v.epoch(&id);
    assert_eq!(ep.status, EpochStatus::Funded);
    assert_eq!(ep.payout, floor);
    assert_eq!(v.unfunded_units(), 0);
    assert_eq!(v.claim(&who, &id), floor);

    // And a new epoch can open again.
    let id2 = h.open(CUT_OFF + HOUR, UNIT);
    assert_eq!(id2, 2);
}

#[test]
fn shortfall_check_counts_all_unfunded_epochs() {
    // Epoch 1 closed but unfunded; epoch 2 open. A clawback below the combined
    // unfunded total blocks epoch 2 requests and funding epoch 1.
    let h = H::new();
    let v = h.vault();
    let id1 = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(15 * UNIT);
    v.request(&who, &(10 * UNIT));
    h.advance(CUT_OFF);
    v.close_epoch(&id1);
    let _id2 = h.open(CUT_OFF + HOUR, 10 * UNIT);
    v.request(&who, &(5 * UNIT));
    assert_eq!(v.unfunded_units(), 15 * UNIT);
    assert_eq!(v.rwa_balance(), 15 * UNIT);

    // Fund epoch 1 at par: unfunded drops to 5 units and 10 units of RWA leave.
    v.attest_nav(&NAV_1, &T0);
    v.fund_epoch(&id1, &(10 * UNIT));
    assert_eq!(v.unfunded_units(), 5 * UNIT);
    assert_eq!(v.rwa_balance(), 5 * UNIT);

    // Claw back 1 base unit: epoch 2 is now short.
    h.rwa_admin().clawback(&h.vault, &1);
    assert_eq!(
        v.try_request(&who, &UNIT),
        Err(Ok(Error::RwaShortfall.into()))
    );
    // Claims on the already-funded epoch 1 are unaffected.
    assert_eq!(v.epoch(&id1).status, EpochStatus::Funded);
    assert_eq!(v.claim(&who, &id1), 10 * UNIT);
    assert_eq!(v.epoch(&id1).status, EpochStatus::Settled);
}

#[test]
fn failed_open_epoch_reverts_auto_close_and_epoch_can_be_closed_separately() {
    // open_epoch auto-closes an expired epoch, then checks the shortfall guard.
    // When that guard fails the whole invocation reverts, so the expired epoch
    // stays Open (no half-applied state); close_epoch then closes it on its own.
    let h = H::new();
    let v = h.vault();
    let first = h.open(CUT_OFF, 10 * UNIT);
    let who = h.holder(10 * UNIT);
    v.request(&who, &(10 * UNIT));
    h.rwa_admin().clawback(&h.vault, &5);
    h.advance(CUT_OFF);

    assert_eq!(
        v.try_open_epoch(&(CUT_OFF + HOUR), &UNIT),
        Err(Ok(Error::RwaShortfall.into()))
    );
    let ep = v.epoch(&first);
    assert_eq!(ep.status, EpochStatus::Open);
    assert_eq!(ep.closed_at, None);
    assert_eq!(v.open_epoch_id(), Some(first));
    // No epoch id was consumed by the failed open.
    assert_eq!(v.next_epoch_id(), 2);

    // close_epoch is permissionless (no auth entries) and works during a shortfall.
    h.env.mock_auths(&[]);
    v.close_epoch(&first);
    h.env.mock_all_auths();
    let ep = v.epoch(&first);
    assert_eq!(ep.status, EpochStatus::Closed);
    assert_eq!(ep.closed_at, Some(CUT_OFF));
    assert_eq!(v.open_epoch_id(), None);
    // Opening stays blocked until the shortfall is restored.
    assert_eq!(
        v.try_open_epoch(&(CUT_OFF + HOUR), &UNIT),
        Err(Ok(Error::RwaShortfall.into()))
    );
    h.rwa_admin().mint(&h.vault, &5);
    let second = h.open(CUT_OFF + HOUR, UNIT);
    assert_eq!(second, 2);
}

// ---------------------------------------------------------------- admin / views

#[test]
fn pause_unpause_are_admin_only_and_emit_events() {
    let h = H::new();
    let v = h.vault();

    // Wrong signer: no auth at all.
    h.env.mock_auths(&[]);
    assert!(v.try_pause().is_err());
    assert!(v.try_unpause().is_err());
    h.env.mock_all_auths();

    v.pause();
    assert_eq!(
        h.events_of(&h.vault),
        [events::Paused {
            by: h.admin.clone()
        }
        .to_xdr(&h.env, &h.vault)]
    );
    assert!(v.paused());
    v.unpause();
    assert_eq!(
        h.events_of(&h.vault),
        [events::Unpaused {
            by: h.admin.clone()
        }
        .to_xdr(&h.env, &h.vault)]
    );
    assert!(!v.paused());
}

#[test]
fn set_issuer_agent_rotates_agent_and_rejects_admin() {
    let h = H::new();
    let v = h.vault();
    let new_agent = Address::generate(&h.env);

    // Only the admin can rotate; the current agent cannot.
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &MockAuthInvoke {
            contract: &h.vault,
            fn_name: "set_issuer_agent",
            args: (new_agent.clone(),).into_val(&h.env),
            sub_invokes: &[],
        },
    }]);
    assert!(v.try_set_issuer_agent(&new_agent).is_err());
    h.env.mock_all_auths();

    // The new agent cannot be the admin.
    assert_eq!(
        v.try_set_issuer_agent(&h.admin),
        Err(Ok(Error::InvalidConfig.into()))
    );
    v.set_issuer_agent(&new_agent);
    assert_eq!(
        h.events_of(&h.vault),
        [events::IssuerAgentChanged {
            old: h.agent.clone(),
            new: new_agent.clone(),
        }
        .to_xdr(&h.env, &h.vault)]
    );
    let cfg = v.config();
    assert_eq!(cfg.admin, h.admin);
    assert_eq!(cfg.issuer_agent, new_agent);

    // The old agent can no longer open epochs, even with a matching auth entry.
    let old_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "open_epoch",
        args: (CUT_OFF, UNIT).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &old_auth,
    }]);
    assert!(v.try_open_epoch(&CUT_OFF, &UNIT).is_err());

    // The new agent can.
    h.env.mock_auths(&[MockAuth {
        address: &new_agent,
        invoke: &old_auth,
    }]);
    let id = v.open_epoch(&CUT_OFF, &UNIT);
    assert_eq!(id, 1);

    // Funding pulls USDC from the new agent, not the old one.
    h.env.mock_all_auths();
    let who = h.holder(UNIT);
    v.request(&who, &UNIT);
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    h.attest(NAV_1);
    assert!(v.try_fund_epoch(&id, &UNIT).is_err()); // new agent has no USDC yet
    h.usdc_admin().mint(&new_agent, &UNIT);
    v.fund_epoch(&id, &UNIT);
    assert_eq!(h.usdc_token().balance(&new_agent), 0);
    assert_eq!(v.epoch(&id).payout, UNIT);
}

#[test]
fn set_redemption_account_rotates_destination_and_rejects_vault() {
    let h = H::new();
    let v = h.vault();
    let new_account = Address::generate(&h.env);
    h.rwa_admin().set_authorized(&new_account, &true);

    // Setting the account to the vault itself is rejected.
    let me = h.vault.clone();
    assert_eq!(
        v.try_set_redemption_account(&me),
        Err(Ok(Error::InvalidConfig.into()))
    );
    v.set_redemption_account(&new_account);
    assert_eq!(
        h.events_of(&h.vault),
        [events::RedemptionAccountChanged {
            old: h.redemption.clone(),
            new: new_account.clone(),
        }
        .to_xdr(&h.env, &h.vault)]
    );
    assert_eq!(v.config().redemption_account, new_account);

    // Funding now sends the RWA to the new account.
    let (id, who) = h.closed_epoch_with(5 * UNIT);
    h.attest(NAV_1);
    v.fund_epoch(&id, &(5 * UNIT));
    assert_eq!(h.rwa_token().balance(&new_account), 5 * UNIT);
    assert_eq!(h.rwa_token().balance(&h.redemption), 0);
    assert_eq!(v.claim(&who, &id), 5 * UNIT);
}

#[test]
fn set_limits_validates_and_updates_config() {
    let h = H::new();
    let v = h.vault();
    let base = v.config();

    assert_eq!(
        v.try_set_limits(&0, &1_000, &500),
        Err(Ok(Error::InvalidConfig.into()))
    );
    assert_eq!(
        v.try_set_limits(&DAY, &10_001, &500),
        Err(Ok(Error::InvalidConfig.into()))
    );
    assert_eq!(
        v.try_set_limits(&DAY, &1_000, &10_000),
        Err(Ok(Error::InvalidConfig.into()))
    );
    assert_eq!(v.config().max_nav_age, base.max_nav_age);

    v.set_limits(&(2 * DAY), &2_000, &250);
    assert_eq!(
        h.events_of(&h.vault),
        [events::LimitsChanged {
            max_nav_age: 2 * DAY,
            max_nav_step_bps: 2_000,
            max_funding_gap_bps: 250,
        }
        .to_xdr(&h.env, &h.vault)]
    );
    let cfg = v.config();
    assert_eq!(cfg.max_nav_age, 2 * DAY);
    assert_eq!(cfg.max_nav_step_bps, 2_000);
    assert_eq!(cfg.max_funding_gap_bps, 250);
    assert_eq!(cfg.admin, base.admin);
    assert_eq!(cfg.receipt_wasm, base.receipt_wasm);

    // New limits take effect: with 2000 bps (20%), a 21% step must fail and a
    // 20% step must pass.
    v.attest_nav(&NAV_1, &(T0 - 10));
    assert_eq!(
        v.try_attest_nav(&(NAV_1 + NAV_1 * 21 / 100), &(T0 - 9)),
        Err(Ok(Error::NavStepTooLarge.into()))
    );
    v.attest_nav(&(NAV_1 + NAV_1 * 20 / 100), &(T0 - 9));
    assert_eq!(v.nav().unwrap().value, NAV_1 + NAV_1 * 20 / 100);
}

// -------------------------------------------------------- authorization trees

/// `request` and `fund_epoch` call a token contract that performs its own
/// `require_auth` for the same address. An address's authorization tree therefore
/// contains the nested token call as a sub-invoke (this is the tree a transaction
/// simulation produces; the user still signs one auth entry per address). These
/// tests use `mock_auths` with the real trees - no `mock_all_auths`.
#[test]
fn single_auth_tree_covers_nested_token_transfers() {
    let h = H::new();
    let v = h.vault();
    let who = h.holder(10 * UNIT);
    // Create the second holder before switching to strict `mock_auths`, since
    // minting/authorizing holders needs the issuer's auth.
    let who2 = h.holder(UNIT);
    let amount = 10 * UNIT;

    // open_epoch: agent only, no nested auth for the agent.
    let open_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "open_epoch",
        args: (CUT_OFF, amount).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &open_auth,
    }]);
    let id = v.open_epoch(&CUT_OFF, &amount);

    // request: the holder's tree is vault.request -> rwa.transfer(holder -> vault).
    let rwa_transfer = MockAuthInvoke {
        contract: &h.rwa,
        fn_name: "transfer",
        args: (who.clone(), h.vault.clone(), amount).into_val(&h.env),
        sub_invokes: &[],
    };
    let req_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "request",
        args: (who.clone(), amount).into_val(&h.env),
        sub_invokes: &[rwa_transfer],
    };
    h.env.mock_auths(&[MockAuth {
        address: &who,
        invoke: &req_auth,
    }]);
    v.request(&who, &amount);
    assert_eq!(h.receipt(id).balance(&who), amount);

    // A root-only auth entry without the nested transfer sub-invoke is rejected.
    let root_only = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "request",
        args: (who2.clone(), UNIT).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &who2,
        invoke: &root_only,
    }]);
    assert!(v.try_request(&who2, &UNIT).is_err());
    assert_eq!(h.receipt(id).balance(&who2), 0);

    // Wrong root arguments do not authorize a different request either.
    let who2_transfer = MockAuthInvoke {
        contract: &h.rwa,
        fn_name: "transfer",
        args: (who2.clone(), h.vault.clone(), UNIT + 1).into_val(&h.env),
        sub_invokes: &[],
    };
    let bad_req = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "request",
        args: (who2.clone(), UNIT + 1).into_val(&h.env),
        sub_invokes: core::slice::from_ref(&who2_transfer),
    };
    h.env.mock_auths(&[MockAuth {
        address: &who2,
        invoke: &bad_req,
    }]);
    assert!(v.try_request(&who2, &UNIT).is_err());

    // An unrelated signer cannot authorize the request.
    let unrelated = Address::generate(&h.env);
    let good_who2 = MockAuthInvoke {
        contract: &h.rwa,
        fn_name: "transfer",
        args: (who2.clone(), h.vault.clone(), UNIT).into_val(&h.env),
        sub_invokes: &[],
    };
    let good_req2 = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "request",
        args: (who2.clone(), UNIT).into_val(&h.env),
        sub_invokes: &[good_who2],
    };
    h.env.mock_auths(&[MockAuth {
        address: &unrelated,
        invoke: &good_req2,
    }]);
    assert!(v.try_request(&who2, &UNIT).is_err());

    // close_epoch is permissionless: no authorization entries at all.
    h.advance(CUT_OFF);
    h.env.mock_auths(&[]);
    v.close_epoch(&id);

    // attest_nav: agent only, no nested auth.
    let attest_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "attest_nav",
        args: (NAV_1, CUT_OFF).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &attest_auth,
    }]);
    v.attest_nav(&NAV_1, &CUT_OFF);

    // fund_epoch: agent's tree is vault.fund_epoch -> usdc.transfer(agent -> vault).
    let usdc_transfer = MockAuthInvoke {
        contract: &h.usdc,
        fn_name: "transfer",
        args: (h.agent.clone(), h.vault.clone(), amount).into_val(&h.env),
        sub_invokes: &[],
    };
    let fund_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "fund_epoch",
        args: (id, amount).into_val(&h.env),
        sub_invokes: &[usdc_transfer],
    };
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &fund_auth,
    }]);
    v.fund_epoch(&id, &amount);
    assert_eq!(v.epoch(&id).status, EpochStatus::Funded);

    // claim: holder only at the root. The vault burns via its own receipt
    // authority and pays USDC from its own balance, so no sub-invoke is needed.
    let claim_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "claim",
        args: (who.clone(), id).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &who,
        invoke: &claim_auth,
    }]);
    let out = v.claim(&who, &id);
    assert_eq!(out, amount);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
    assert_eq!(h.usdc_token().balance(&who), amount);
}

#[test]
fn admin_mutations_reject_agent_and_strangers() {
    let h = H::new();
    let v = h.vault();
    let someone = Address::generate(&h.env);

    let pause_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "pause",
        args: ().into_val(&h.env),
        sub_invokes: &[],
    };
    // Agent cannot pause.
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &pause_auth,
    }]);
    assert!(v.try_pause().is_err());
    // Stranger cannot pause.
    h.env.mock_auths(&[MockAuth {
        address: &someone,
        invoke: &pause_auth,
    }]);
    assert!(v.try_pause().is_err());
    // Admin can pause.
    h.env.mock_auths(&[MockAuth {
        address: &h.admin,
        invoke: &pause_auth,
    }]);
    v.pause();
    assert!(v.paused());
    h.env.mock_all_auths();

    // set_limits / set_redemption_account are admin only as well.
    let limits_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "set_limits",
        args: (DAY, 1_000u32, 500u32).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &limits_auth,
    }]);
    assert!(v.try_set_limits(&DAY, &1_000, &500).is_err());

    let new_account = Address::generate(&h.env);
    let account_auth = MockAuthInvoke {
        contract: &h.vault,
        fn_name: "set_redemption_account",
        args: (new_account.clone(),).into_val(&h.env),
        sub_invokes: &[],
    };
    h.env.mock_auths(&[MockAuth {
        address: &h.agent,
        invoke: &account_auth,
    }]);
    assert!(v.try_set_redemption_account(&new_account).is_err());
    h.env.mock_all_auths();
}

// ------------------------------------------------------------- classic flow

#[test]
fn full_lifecycle_with_discount_buyer() {
    // End-to-end: two depositors, one sells receipts OTC to an LP at a discount,
    // close, NAV, fund below NAV, everyone claims; final USDC sums to payout.
    let h = H::new();
    let v = h.vault();
    let cap = 1_000 * UNIT;
    let id = h.open(CUT_OFF, cap);
    let alice = h.holder(600 * UNIT);
    let bob = h.holder(400 * UNIT);
    let lp = h.empty_holder();

    v.request(&alice, &(600 * UNIT));
    v.request(&bob, &(400 * UNIT));
    assert_eq!(h.receipt_supply(id), 1_000 * UNIT);

    // Bob sells 400 receipts to an LP at 90% of par (simulating a fill).
    h.receipt(id).transfer(&bob, &lp, &(400 * UNIT));
    let discount_price = 360 * UNIT; // 90% of 400
    h.usdc_admin().mint(&lp, &discount_price);
    h.usdc_token().transfer(&lp, &bob, &discount_price);

    // Cutoff and permissionless close.
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    assert_eq!(v.epoch(&id).status, EpochStatus::Closed);

    // Attest NAV 1.00 and fund with actual proceeds 2% below par (above the 5% floor).
    v.attest_nav(&NAV_1, &CUT_OFF);
    let payout = 980 * UNIT;
    v.fund_epoch(&id, &payout);
    assert_eq!(v.epoch(&id).payout, payout);

    // Alice claims 600/1000 of payout, LP (last holder) claims 400/1000.
    assert_eq!(v.claim(&alice, &id), 588 * UNIT);
    assert_eq!(v.claim(&lp, &id), 392 * UNIT);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
    assert_eq!(v.epoch(&id).claimed_usdc, payout);
    assert_eq!(v.usdc_balance(), 0);
    assert_eq!(h.usdc_token().balance(&alice), 588 * UNIT);
    assert_eq!(h.usdc_token().balance(&bob), discount_price);
    // The LP spent `discount_price` and received the 392 claim; net profit is 32.
    assert_eq!(h.usdc_token().balance(&lp), 392 * UNIT);
    assert_eq!(h.usdc_token().balance(&lp) - discount_price, 32 * UNIT);

    // RWA reached the issuer's redemption account.
    assert_eq!(h.rwa_token().balance(&h.redemption), 1_000 * UNIT);
    assert_eq!(v.rwa_balance(), 0);
    assert_eq!(v.unfunded_units(), 0);
}

#[test]
fn two_epochs_are_independent_through_funding_and_claims() {
    let h = H::new();
    let v = h.vault();
    let who = h.holder(20 * UNIT);

    // Epoch 1: deposit 10 whole units.
    let id1 = h.open(CUT_OFF, 10 * UNIT);
    v.request(&who, &(10 * UNIT));

    // Epoch 2 opens after epoch 1 expires; epoch 1 is auto-closed as Closed.
    h.advance(CUT_OFF + 10);
    let id2 = h.open(CUT_OFF + HOUR, 10 * UNIT);
    assert_eq!(v.epoch(&id1).status, EpochStatus::Closed);
    v.request(&who, &(10 * UNIT));
    assert_eq!(v.unfunded_units(), 20 * UNIT);
    assert_eq!(h.receipt(id1).balance(&who), 10 * UNIT);
    assert_eq!(h.receipt(id2).balance(&who), 10 * UNIT);

    // Fund epoch 1 at NAV 10.00: expected 100, floor 95.
    v.attest_nav(&(10 * NAV_1), &(CUT_OFF + 10));
    let floor1 = v.funding_floor(&id1).unwrap().min_payout;
    assert_eq!(floor1, 95 * UNIT);
    v.fund_epoch(&id1, &floor1);
    assert_eq!(v.unfunded_units(), 10 * UNIT);
    assert_eq!(v.rwa_balance(), 10 * UNIT);
    assert_eq!(v.claim(&who, &id1), floor1);
    assert_eq!(v.epoch(&id1).status, EpochStatus::Settled);
    assert_eq!(h.receipt(id2).balance(&who), 10 * UNIT);

    // Epoch 2 closes at its own cutoff and funds at a fresh (higher) NAV.
    h.advance(CUT_OFF + HOUR);
    v.close_epoch(&id2);
    v.attest_nav(&(11 * NAV_1), &(CUT_OFF + HOUR)); // +10% step allowed
    let floor2 = v.funding_floor(&id2).unwrap().min_payout;
    assert_eq!(floor2, 104 * UNIT + UNIT / 2); // ceil(110 * 0.95 = 104.5 USDC)
    v.fund_epoch(&id2, &floor2);
    assert_eq!(v.claim(&who, &id2), floor2);
    assert_eq!(v.epoch(&id2).status, EpochStatus::Settled);
    assert_eq!(v.usdc_balance(), 0);
    assert_eq!(v.unfunded_units(), 0);
    assert_eq!(v.rwa_balance(), 0);
}

// ----------------------------------------------------- invariants / property

#[test]
fn invariant_unfunded_units_equals_rwa_balance_without_donations() {
    // Invariants 1 & 3: the vault holds exactly its unfunded deposits; unfunded
    // units equal the sum of open + closed epoch units.
    let h = H::new();
    let v = h.vault();
    let who = h.holder(100 * UNIT);

    let mut expected = 0i128;
    let id1 = h.open(CUT_OFF, 30 * UNIT);
    v.request(&who, &(10 * UNIT));
    expected += 10 * UNIT;
    assert_eq!(v.unfunded_units(), expected);
    assert_eq!(v.rwa_balance(), expected);

    h.advance(CUT_OFF);
    v.close_epoch(&id1);
    let id2 = h.open(CUT_OFF + HOUR, 30 * UNIT);
    v.request(&who, &(20 * UNIT));
    expected += 20 * UNIT;
    assert_eq!(v.unfunded_units(), expected);
    assert_eq!(v.rwa_balance(), expected);

    h.advance(CUT_OFF + HOUR);
    v.close_epoch(&id2);
    let _id3 = h.open(CUT_OFF + 2 * HOUR, 30 * UNIT);
    assert_eq!(v.unfunded_units(), expected);
    assert_eq!(v.rwa_balance(), expected);

    // Funding epoch 1 releases exactly its units from both sides.
    v.attest_nav(&NAV_1, &(CUT_OFF + HOUR));
    v.fund_epoch(&id1, &(10 * UNIT));
    expected -= 10 * UNIT;
    assert_eq!(v.unfunded_units(), expected);
    assert_eq!(v.rwa_balance(), expected);

    // Invariant 4: claimed USDC never exceeds the payout.
    let ep1 = v.epoch(&id1);
    assert_eq!(ep1.claimed_usdc, 0);
    assert_eq!(v.claim(&who, &id1), 10 * UNIT);
    let ep1 = v.epoch(&id1);
    assert!(ep1.claimed_usdc <= ep1.payout);
    assert_eq!(ep1.claimed_usdc, 10 * UNIT);
    assert_eq!(ep1.status, EpochStatus::Settled);
}

#[test]
fn invariant_sum_of_claims_equals_payout_for_many_holders() {
    // Claim order shuffled across 7 holders with odd amounts; each payout matches
    // the documented formula and the total paid equals the payout.
    let h = H::new();
    let v = h.vault();
    let amounts: [i128; 7] = [1, 7, 13, 29, 101, 999, 123_457];
    let total: i128 = amounts.iter().sum(); // 124_607
    let id = h.open(CUT_OFF, total);
    let mut holders = std::vec::Vec::new();
    for a in amounts.iter() {
        let who = h.holder(*a);
        v.request(&who, a);
        holders.push((who, *a));
    }
    h.advance(CUT_OFF);
    v.close_epoch(&id);
    v.attest_nav(&1_000_000, &CUT_OFF); // expected small; payout is far above the floor
    let payout = 1_000_003i128; // odd payout to stress rounding
    v.fund_epoch(&id, &payout);

    let order = [3usize, 0, 6, 2, 5, 1, 4];
    let mut paid = 0i128;
    let mut claimed_units = 0i128;
    for (step, idx) in order.iter().enumerate() {
        let (who, units) = holders[*idx].clone();
        let supply = h.receipt_supply(id);
        let out = v.claim(&who, &id);
        let expected = if units == supply {
            assert_eq!(
                step,
                order.len() - 1,
                "last holder must be last in this order"
            );
            payout - paid
        } else {
            (units * payout) / total
        };
        assert_eq!(out, expected);
        paid += out;
        claimed_units += units;
        // Invariant 4 at every step.
        let ep = v.epoch(&id);
        assert!(ep.claimed_usdc <= ep.payout);
        assert_eq!(ep.claimed_usdc, paid);
        assert_eq!(ep.claimed_units, claimed_units);
    }
    assert_eq!(paid, payout);
    assert_eq!(v.epoch(&id).status, EpochStatus::Settled);
    assert_eq!(v.usdc_balance(), 0);
}

#[test]
fn only_one_epoch_is_open_at_a_time() {
    // Invariant 2 across a sequence of opens/closes.
    let h = H::new();
    let v = h.vault();
    let id1 = h.open(CUT_OFF, UNIT);
    assert_eq!(v.open_epoch_id(), Some(id1));
    h.advance(CUT_OFF);
    let id2 = h.open(CUT_OFF + HOUR, UNIT);
    assert_eq!(v.open_epoch_id(), Some(id2));
    assert_eq!(v.epoch(&id1).status, EpochStatus::Settled);
    assert_eq!(v.epoch(&id2).status, EpochStatus::Open);
    h.advance(CUT_OFF + HOUR);
    v.close_epoch(&id2);
    assert_eq!(v.open_epoch_id(), None);
    assert_eq!(v.epoch(&id2).status, EpochStatus::Settled);
    let id3 = h.open(CUT_OFF + 2 * HOUR, UNIT);
    assert_eq!(v.open_epoch_id(), Some(id3));
    assert_eq!(v.next_epoch_id(), 4);
}
