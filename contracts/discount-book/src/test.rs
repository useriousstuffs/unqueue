#![cfg(test)]
//! Tests for the discount book.
//!
//! Every invariant in `docs/ARCHITECTURE.md` §8 for the book (13–17) has a named
//! test here. The book is token-agnostic, so the tests use a test-only
//! `MockToken` with configurable decimals and an optional transfer fee (to
//! exercise the balance-delta checks). Most tests use `mock_all_auths`; the
//! `single_auth_tree_*` test uses strict `env.mock_auths` with real nested
//! authorization trees.

extern crate std;

use std::panic::{catch_unwind, AssertUnwindSafe};

use soroban_sdk::testutils::{
    Address as _, ContractEvents, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Event, IntoVal, Vec};

use crate::events;
use crate::{Bid, DiscountBook, DiscountBookClient, Error};

// ---------------------------------------------------------------- mock token

#[contracttype]
#[derive(Clone)]
enum TokenKey {
    Decimals,
    FeeBps,
    Balance(Address),
}

/// Test-only token: configurable decimals, open mint, `balance`, and `transfer`
/// with `from.require_auth()`. A non-zero `fee_bps` makes the recipient receive
/// less than the sent amount, which exercises the book's balance-delta checks.
#[contract]
pub struct MockToken;

#[contractimpl]
impl MockToken {
    pub fn __constructor(e: Env, decimals: u32, fee_bps: u32) {
        e.storage().instance().set(&TokenKey::Decimals, &decimals);
        e.storage().instance().set(&TokenKey::FeeBps, &fee_bps);
    }

    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&TokenKey::Decimals).unwrap()
    }

    pub fn set_fee_bps(e: Env, fee_bps: u32) {
        e.storage().instance().set(&TokenKey::FeeBps, &fee_bps);
    }

    pub fn mint(e: Env, to: Address, amount: i128) {
        let key = TokenKey::Balance(to);
        let bal: i128 = e.storage().persistent().get(&key).unwrap_or(0);
        e.storage().persistent().set(&key, &(bal + amount));
    }

    pub fn balance(e: Env, id: Address) -> i128 {
        e.storage()
            .persistent()
            .get(&TokenKey::Balance(id))
            .unwrap_or(0)
    }

    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        if amount <= 0 {
            panic!("invalid amount");
        }
        let from_key = TokenKey::Balance(from);
        let from_bal: i128 = e.storage().persistent().get(&from_key).unwrap_or(0);
        if from_bal < amount {
            panic!("insufficient balance");
        }
        e.storage()
            .persistent()
            .set(&from_key, &(from_bal - amount));
        let fee_bps: u32 = e.storage().instance().get(&TokenKey::FeeBps).unwrap_or(0);
        let fee = amount * fee_bps as i128 / 10_000;
        let to_key = TokenKey::Balance(to);
        let to_bal: i128 = e.storage().persistent().get(&to_key).unwrap_or(0);
        e.storage()
            .persistent()
            .set(&to_key, &(to_bal + amount - fee));
    }
}

// ------------------------------------------------------------------- harness

/// Start timestamp for every test (2027-01-15 08:00:00 UTC).
const T0: u64 = 1_800_000_000;
/// 10^7: default decimals for both mock tokens (like classic USDC / RWA).
const UNIT: i128 = 10_000_000;

struct H {
    env: Env,
    usdc: Address,
    registrar: Address,
    book: Address,
}

impl H {
    fn new() -> Self {
        Self::with_usdc(7, 0)
    }

    fn with_usdc(usdc_decimals: u32, usdc_fee_bps: u32) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(T0);
        let usdc = env.register(MockToken, (usdc_decimals, usdc_fee_bps));
        let registrar = Address::generate(&env);
        let book = env.register(DiscountBook, (usdc.clone(), registrar.clone()));
        Self {
            env,
            usdc,
            registrar,
            book,
        }
    }

    fn book(&self) -> DiscountBookClient<'static> {
        DiscountBookClient::new(&self.env, &self.book)
    }

    fn token(&self, addr: &Address) -> MockTokenClient<'static> {
        MockTokenClient::new(&self.env, addr)
    }

    fn usdc(&self) -> MockTokenClient<'static> {
        self.token(&self.usdc)
    }

    /// Deploy a mock token token with `decimals` and register it.
    fn receipt(&self, decimals: u32) -> Address {
        self.receipt_with_fee(decimals, 0)
    }

    /// Deploy a mock receipt token that takes `fee_bps` on transfers, and register it.
    fn receipt_with_fee(&self, decimals: u32, fee_bps: u32) -> Address {
        let addr = self.env.register(MockToken, (decimals, fee_bps));
        self.book().register_receipt(&addr);
        addr
    }

    /// Deploy a mock receipt token without registering it.
    fn unregistered_receipt(&self, decimals: u32) -> Address {
        self.env.register(MockToken, (decimals, 0u32))
    }

    /// Mint USDC to a fresh LP and return the address.
    fn lp(&self, usdc_amount: i128) -> Address {
        let who = Address::generate(&self.env);
        self.usdc().mint(&who, &usdc_amount);
        who
    }

    /// Mint receipt tokens to a fresh holder and return the address.
    fn holder(&self, receipt: &Address, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        self.token(receipt).mint(&who, &amount);
        who
    }

    fn balance(&self, token: &Address, who: &Address) -> i128 {
        self.token(token).balance(who)
    }

    fn events_of(&self, contract: &Address) -> ContractEvents {
        self.env.events().all().filter_by_contract(contract)
    }

    /// Sum of `usdc_remaining` across every bid id in `ids` (active and inactive).
    fn escrow_sum(&self, ids: &[u64]) -> i128 {
        let mut sum = 0i128;
        for id in ids {
            if let Some(b) = self.book().bid(id) {
                sum += b.usdc_remaining;
            }
        }
        sum
    }

    /// Invariant 13: the book's USDC balance equals the sum of active bids'
    /// remaining escrow, and a bid is active iff it has escrow left.
    fn assert_escrow_conserved(&self, ids: &[u64]) {
        let b = self.book();
        for id in ids {
            if let Some(bid) = b.bid(id) {
                assert_eq!(bid.active, bid.usdc_remaining > 0);
            }
        }
        assert_eq!(self.balance(&self.usdc, &self.book), self.escrow_sum(ids));
    }
}

/// Deploys the book with `usdc` and `registrar` and reports whether the
/// constructor accepted them. Optionally deploys at a fixed address so the
/// constructor can be given its own address as an argument.
fn constructor_accepts(
    env: &Env,
    usdc: &Address,
    registrar: &Address,
    at: Option<&Address>,
) -> bool {
    catch_unwind(AssertUnwindSafe(|| match at {
        Some(addr) => {
            env.register_at(addr, DiscountBook, (usdc.clone(), registrar.clone()));
        }
        None => {
            env.register(DiscountBook, (usdc.clone(), registrar.clone()));
        }
    }))
    .is_ok()
}

// --------------------------------------------------------------- constructor

#[test]
fn constructor_stores_config_and_initial_state() {
    let h = H::new();
    let b = h.book();
    assert_eq!(b.usdc(), h.usdc);
    assert_eq!(b.registrar(), h.registrar);
    assert_eq!(b.next_bid_id(), 1);

    let receipt = h.unregistered_receipt(7);
    assert!(!b.is_registered(&receipt));
    assert_eq!(b.bid(&1), None);
    let no_ids: Vec<u64> = Vec::new(&h.env);
    assert_eq!(b.book(&receipt), no_ids);
    assert_eq!(b.best_bid(&receipt), None);
    let no_bids: Vec<Bid> = Vec::new(&h.env);
    assert_eq!(b.bids(&receipt, &0, &10), no_bids);
    assert_eq!(b.quote(&1, &UNIT), None);
}

#[test]
fn constructor_rejects_invalid_config() {
    let env = Env::default();
    env.mock_all_auths();
    let reg = Address::generate(&env);

    // USDC decimals above 18 are rejected.
    let bad_usdc = env.register(MockToken, (19u32, 0u32));
    assert!(!constructor_accepts(&env, &bad_usdc, &reg, None));

    let usdc = env.register(MockToken, (7u32, 0u32));

    // Self-references: usdc == book and registrar == book.
    let at = Address::generate(&env);
    assert!(!constructor_accepts(&env, &at, &reg, Some(&at)));
    let at = Address::generate(&env);
    assert!(!constructor_accepts(&env, &usdc, &at, Some(&at)));

    // Sanity check: the same helper accepts a valid configuration.
    assert!(constructor_accepts(&env, &usdc, &reg, None));
}

// ----------------------------------------------------------------- registrar

#[test]
fn register_receipt_stores_market_and_emits_event() {
    let h = H::new();
    let b = h.book();
    let receipt = h.unregistered_receipt(6);
    assert!(!b.is_registered(&receipt));

    b.register_receipt(&receipt);
    assert_eq!(
        h.events_of(&h.book),
        [events::ReceiptRegistered {
            receipt: receipt.clone(),
        }
        .to_xdr(&h.env, &h.book)]
    );
    assert!(b.is_registered(&receipt));
    // The market exists with an empty book.
    let no_ids: Vec<u64> = Vec::new(&h.env);
    assert_eq!(b.book(&receipt), no_ids);
    assert_eq!(b.bids(&receipt, &0, &10).len(), 0);
    assert_eq!(b.best_bid(&receipt), None);

    // Re-registering the same token is rejected.
    assert_eq!(
        b.try_register_receipt(&receipt),
        Err(Ok(Error::AlreadyRegistered.into()))
    );

    // A token reporting more than 18 decimals is rejected.
    let bad = h.unregistered_receipt(19);
    assert_eq!(
        b.try_register_receipt(&bad),
        Err(Ok(Error::InvalidConfig.into()))
    );
    assert!(!b.is_registered(&bad));
}

// ------------------------------------------------------------------- posting

#[test]
fn post_bid_escrows_usdc_and_keeps_book_sorted() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp1 = h.lp(1_000 * UNIT);
    let lp2 = h.lp(1_000 * UNIT);
    let lp3 = h.lp(1_000 * UNIT);
    let lp4 = h.lp(1_000 * UNIT);

    let id1 = b.post_bid(&lp1, &receipt, &9_000, &(100 * UNIT));
    assert_eq!(id1, 1);
    assert_eq!(
        h.events_of(&h.book),
        [events::BidPosted {
            bid_id: 1,
            lp: lp1.clone(),
            receipt: receipt.clone(),
            price_bps: 9_000,
            usdc_cap: 100 * UNIT,
        }
        .to_xdr(&h.env, &h.book)]
    );
    assert_eq!(
        b.bid(&1),
        Some(Bid {
            id: 1,
            lp: lp1.clone(),
            receipt: receipt.clone(),
            price_bps: 9_000,
            usdc_cap: 100 * UNIT,
            usdc_remaining: 100 * UNIT,
            created_at: T0,
            active: true,
        })
    );
    assert_eq!(h.balance(&h.usdc, &lp1), 900 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 100 * UNIT);

    // Move the clock so each bid gets a distinct created_at.
    h.env.ledger().set_timestamp(T0 + 60);
    let id2 = b.post_bid(&lp2, &receipt, &9_500, &(50 * UNIT));
    h.env.ledger().set_timestamp(T0 + 120);
    // Same price as bid 1; the later id must go after it.
    let id3 = b.post_bid(&lp3, &receipt, &9_000, &(75 * UNIT));
    h.env.ledger().set_timestamp(T0 + 180);
    // Par (100%) is allowed and becomes the best bid.
    let id4 = b.post_bid(&lp4, &receipt, &10_000, &(10 * UNIT));
    assert_eq!((id2, id3, id4), (2, 3, 4));
    // Event of the last invocation (the post_bid above).
    assert_eq!(
        h.events_of(&h.book),
        [events::BidPosted {
            bid_id: 4,
            lp: lp4.clone(),
            receipt: receipt.clone(),
            price_bps: 10_000,
            usdc_cap: 10 * UNIT,
        }
        .to_xdr(&h.env, &h.book)]
    );

    // Invariant 14: price descending, then id ascending.
    let mut order: Vec<u64> = Vec::new(&h.env);
    order.push_back(4);
    order.push_back(2);
    order.push_back(1);
    order.push_back(3);
    assert_eq!(b.book(&receipt), order);
    let best = b.best_bid(&receipt).unwrap();
    assert_eq!(best.id, 4);
    assert_eq!(best.price_bps, 10_000);
    assert_eq!(b.bid(&2).unwrap().created_at, T0 + 60);
    assert_eq!(b.bid(&3).unwrap().created_at, T0 + 120);
    assert_eq!(b.bid(&4).unwrap().created_at, T0 + 180);
    assert_eq!(b.next_bid_id(), 5);

    // Escrow conservation and exact LP debits.
    let ids = [id1, id2, id3, id4];
    h.assert_escrow_conserved(&ids);
    assert_eq!(h.balance(&h.usdc, &h.book), (100 + 50 + 75 + 10) * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp2), 950 * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp3), 925 * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp4), 990 * UNIT);
}

#[test]
fn post_bid_rejects_unregistered_receipt_and_bad_arguments() {
    let h = H::new();
    let b = h.book();
    let unregistered = h.unregistered_receipt(7);
    let lp = h.lp(100 * UNIT);

    // Invariant 17: unregistered receipts cannot receive bids.
    assert_eq!(
        b.try_post_bid(&lp, &unregistered, &9_000, &UNIT),
        Err(Ok(Error::NotRegistered.into()))
    );
    assert_eq!(b.best_bid(&unregistered), None);

    let receipt = h.receipt(7);
    assert_eq!(
        b.try_post_bid(&lp, &receipt, &0, &UNIT),
        Err(Ok(Error::InvalidPrice.into()))
    );
    assert_eq!(
        b.try_post_bid(&lp, &receipt, &10_001, &UNIT),
        Err(Ok(Error::InvalidPrice.into()))
    );
    assert_eq!(
        b.try_post_bid(&lp, &receipt, &9_000, &0),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(
        b.try_post_bid(&lp, &receipt, &9_000, &-1),
        Err(Ok(Error::InvalidAmount.into()))
    );

    // Nothing was consumed or moved by the failed attempts.
    assert_eq!(b.next_bid_id(), 1);
    assert_eq!(b.bid(&1), None);
    assert_eq!(b.book(&receipt).len(), 0);
    assert_eq!(h.balance(&h.usdc, &lp), 100 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 0);

    // Boundary prices 1 and 10_000 are accepted and ordered correctly.
    let lp2 = h.lp(100 * UNIT);
    assert_eq!(b.post_bid(&lp2, &receipt, &1, &UNIT), 1);
    assert_eq!(b.post_bid(&lp2, &receipt, &10_000, &UNIT), 2);
    let mut order: Vec<u64> = Vec::new(&h.env);
    order.push_back(2);
    order.push_back(1);
    assert_eq!(b.book(&receipt), order);
}

#[test]
fn post_bid_reverts_when_usdc_escrow_is_short() {
    let h = H::with_usdc(7, 100); // 1% fee on USDC transfers
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(100 * UNIT);

    assert_eq!(
        b.try_post_bid(&lp, &receipt, &9_000, &(100 * UNIT)),
        Err(Ok(Error::TransferMismatch.into()))
    );
    // Rolled back: no bid id consumed, no escrow retained, LP balance intact.
    assert_eq!(b.next_bid_id(), 1);
    assert_eq!(b.bid(&1), None);
    assert_eq!(b.book(&receipt).len(), 0);
    assert_eq!(h.balance(&h.usdc, &lp), 100 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 0);
}

// ------------------------------------------------------------------- pricing

#[test]
fn quote_scales_across_decimal_differences() {
    // Same decimals (7 / 7).
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(1_000 * UNIT);
    let id = b.post_bid(&lp, &receipt, &9_000, &(100 * UNIT));
    assert_eq!(b.quote(&id, &(100 * UNIT)), Some(90 * UNIT));
    assert_eq!(b.quote(&id, &UNIT), Some(9_000_000)); // 0.9 USDC
                                                      // Rounding down: 1 base unit at 90% -> 0; 3 base units -> floor(2.7) = 2.
    assert_eq!(b.quote(&id, &1), Some(0));
    assert_eq!(b.quote(&id, &3), Some(2));
    // Non-positive amounts and unknown bids return None.
    assert_eq!(b.quote(&id, &0), None);
    assert_eq!(b.quote(&id, &-5), None);
    assert_eq!(b.quote(&(id + 1), &UNIT), None);

    // USDC 6 decimals, receipt 7 decimals: 100 receipts at 90% = 90 USDC (6 dec).
    let h6 = H::with_usdc(6, 0);
    let r7 = h6.receipt(7);
    let lp6 = h6.lp(1_000 * UNIT);
    let id6 = h6.book().post_bid(&lp6, &r7, &9_000, &(100 * UNIT));
    assert_eq!(h6.book().quote(&id6, &(100 * UNIT)), Some(90 * 1_000_000));
    // 11.1111111 receipts at 90% = 9.99999999 USDC -> 9.999999 (6 dec).
    assert_eq!(h6.book().quote(&id6, &111_111_111), Some(9_999_999));

    // USDC 8 decimals, receipt 6 decimals: 1.000001 receipts at 95% = 0.95000095 USDC.
    let h8 = H::with_usdc(8, 0);
    let usdc_unit8 = 100_000_000i128;
    let r6 = h8.receipt(6);
    let lp8 = h8.lp(1_000 * usdc_unit8);
    let id8 = h8.book().post_bid(&lp8, &r6, &9_500, &(100 * usdc_unit8));
    assert_eq!(h8.book().quote(&id8, &1_000_001), Some(95_000_095));
    assert_eq!(
        h8.book().quote(&id8, &(10 * 1_000_000)),
        Some(950 * usdc_unit8 / 100) // 10 receipts at 95% = 9.5 USDC
    );
}

#[test]
fn quote_overflow_returns_none_and_fill_returns_overflow() {
    // USDC 8 decimals, receipt 6 decimals: converting i128::MAX base units of
    // receipts to 8-decimal USDC at par overflows i128.
    let h = H::with_usdc(8, 0);
    let b = h.book();
    let usdc_unit8 = 100_000_000i128;
    let r6 = h.receipt(6);
    let lp = h.lp(1_000 * usdc_unit8);
    let holder = h.holder(&r6, i128::MAX);
    let id = b.post_bid(&lp, &r6, &10_000, &(100 * usdc_unit8));
    assert_eq!(b.quote(&id, &i128::MAX), None);
    assert_eq!(
        b.try_fill(&holder, &id, &i128::MAX, &0),
        Err(Ok(Error::Overflow.into()))
    );
    // Two-thirds of the maximum still fits: floor(MAX * 100 / 1?) -> check a big
    // but representable quote: 100 receipts at par = 100 USDC (8 dec).
    assert_eq!(b.quote(&id, &(100 * 1_000_000)), Some(100 * usdc_unit8));
}

// -------------------------------------------------------------------- filling

#[test]
fn fill_moves_receipts_and_usdc_and_deactivates_when_spent() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp_best = h.lp(200 * UNIT);
    let lp_next = h.lp(200 * UNIT);
    let holder = h.holder(&receipt, 250 * UNIT);

    // Best bid: 95% for up to 100 USDC. Next: 90% for up to 90 USDC.
    let bid_best = b.post_bid(&lp_best, &receipt, &9_500, &(100 * UNIT));
    let bid_next = b.post_bid(&lp_next, &receipt, &9_000, &(90 * UNIT));

    // Partial fill: sell 20 receipts at 95% -> 19 USDC.
    let out = b.fill(&holder, &bid_best, &(20 * UNIT), &(19 * UNIT));
    assert_eq!(out, 19 * UNIT);
    assert_eq!(
        h.events_of(&h.book),
        [events::Filled {
            bid_id: bid_best,
            holder: holder.clone(),
            lp: lp_best.clone(),
            receipt: receipt.clone(),
            receipt_amount: 20 * UNIT,
            usdc_out: 19 * UNIT,
            usdc_remaining: 81 * UNIT,
        }
        .to_xdr(&h.env, &h.book)]
    );

    // Invariant 15: receipts move holder -> LP; USDC moves book -> holder.
    assert_eq!(out, b.quote(&bid_best, &(20 * UNIT)).unwrap());
    assert_eq!(h.balance(&receipt, &holder), 230 * UNIT);
    assert_eq!(h.balance(&receipt, &lp_best), 20 * UNIT);
    assert_eq!(h.balance(&h.usdc, &holder), 19 * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp_best), 100 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 171 * UNIT);

    // The partially filled bid stays active at the same book position.
    let bid = b.bid(&bid_best).unwrap();
    assert_eq!(bid.usdc_cap, 100 * UNIT);
    assert_eq!(bid.usdc_remaining, 81 * UNIT);
    assert!(bid.active);
    let mut order: Vec<u64> = Vec::new(&h.env);
    order.push_back(bid_best);
    order.push_back(bid_next);
    assert_eq!(b.book(&receipt), order);
    assert_eq!(b.best_bid(&receipt).unwrap().id, bid_best);
    h.assert_escrow_conserved(&[bid_best, bid_next]);

    // Full fill of the next bid: 100 receipts at 90% = 90 USDC, exactly its escrow.
    let out2 = b.fill(&holder, &bid_next, &(100 * UNIT), &(90 * UNIT));
    assert_eq!(out2, 90 * UNIT);
    let spent = b.bid(&bid_next).unwrap();
    assert_eq!(spent.usdc_remaining, 0);
    assert!(!spent.active);
    let mut only_best: Vec<u64> = Vec::new(&h.env);
    only_best.push_back(bid_best);
    assert_eq!(b.book(&receipt), only_best);
    assert_eq!(h.balance(&h.usdc, &holder), 109 * UNIT);
    assert_eq!(h.balance(&receipt, &holder), 130 * UNIT);
    assert_eq!(h.balance(&receipt, &lp_next), 100 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 81 * UNIT);
    h.assert_escrow_conserved(&[bid_best, bid_next]);

    // An inactive bid cannot be filled again and leaves pagination.
    assert_eq!(
        b.try_fill(&holder, &bid_next, &UNIT, &0),
        Err(Ok(Error::BidNotActive.into()))
    );
    let active = b.bids(&receipt, &0, &10);
    assert_eq!(active.len(), 1);
    assert_eq!(active.get(0).unwrap().id, bid_best);
}

#[test]
fn fill_checks_amounts_cap_and_slippage() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(100 * UNIT);
    let holder = h.holder(&receipt, 1_000 * UNIT);
    let id = b.post_bid(&lp, &receipt, &9_000, &(90 * UNIT));

    // Unknown bid.
    assert_eq!(
        b.try_fill(&holder, &(id + 1), &UNIT, &0),
        Err(Ok(Error::BidNotFound.into()))
    );
    // Bad input amounts.
    assert_eq!(
        b.try_fill(&holder, &id, &0, &0),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(
        b.try_fill(&holder, &id, &-1, &0),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(
        b.try_fill(&holder, &id, &UNIT, &-1),
        Err(Ok(Error::InvalidAmount.into()))
    );
    // Quote rounds down to zero -> ZeroOutput.
    assert_eq!(
        b.try_fill(&holder, &id, &1, &0),
        Err(Ok(Error::ZeroOutput.into()))
    );
    // 101 receipts at 90% = 90.9 USDC > 90 USDC remaining -> ExceedsCap.
    assert_eq!(
        b.try_fill(&holder, &id, &(101 * UNIT), &0),
        Err(Ok(Error::ExceedsCap.into()))
    );
    // Slippage: 10 receipts quote 9 USDC; asking for one base unit more fails.
    assert_eq!(
        b.try_fill(&holder, &id, &(10 * UNIT), &(9 * UNIT + 1)),
        Err(Ok(Error::Slippage.into()))
    );

    // Nothing changed by all of the failed attempts.
    let bid = b.bid(&id).unwrap();
    assert_eq!(bid.usdc_remaining, 90 * UNIT);
    assert!(bid.active);
    assert_eq!(h.balance(&receipt, &holder), 1_000 * UNIT);
    assert_eq!(h.balance(&h.usdc, &holder), 0);
    assert_eq!(h.balance(&h.usdc, &h.book), 90 * UNIT);

    // min_usdc_out == out succeeds.
    assert_eq!(b.fill(&holder, &id, &(10 * UNIT), &(9 * UNIT)), 9 * UNIT);
    assert_eq!(b.bid(&id).unwrap().usdc_remaining, 81 * UNIT);
    // Flooring inside a fill: 3 base units at 90% -> floor(2.7) = 2 base units.
    assert_eq!(b.fill(&holder, &id, &3, &2), 2);
    assert_eq!(b.bid(&id).unwrap().usdc_remaining, 81 * UNIT - 2);
}

#[test]
fn self_fill_skips_receipt_leg_and_pays_lp_from_own_escrow() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(100 * UNIT);
    let id = b.post_bid(&lp, &receipt, &9_000, &(90 * UNIT));
    // The LP holds 10 receipts and fills their own bid with them.
    h.token(&receipt).mint(&lp, &(10 * UNIT));
    assert_eq!(h.balance(&h.usdc, &lp), 10 * UNIT);

    let out = b.fill(&lp, &id, &(10 * UNIT), &(9 * UNIT));
    assert_eq!(out, 9 * UNIT);
    // Receipts stayed with the LP (balance unchanged); USDC came from escrow.
    assert_eq!(h.balance(&receipt, &lp), 10 * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp), 19 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 81 * UNIT);
    assert_eq!(b.bid(&id).unwrap().usdc_remaining, 81 * UNIT);
}

#[test]
fn fill_reverts_on_receipt_or_usdc_transfer_mismatch() {
    // Fee-taking USDC: escrow is posted with fee off, then the fee is turned on.
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(100 * UNIT);
    let holder = h.holder(&receipt, 50 * UNIT);
    let id = b.post_bid(&lp, &receipt, &9_000, &(90 * UNIT));
    h.usdc().set_fee_bps(&100); // 1% fee on USDC transfers
    assert_eq!(
        b.try_fill(&holder, &id, &(10 * UNIT), &0),
        Err(Ok(Error::TransferMismatch.into()))
    );
    // Everything rolled back.
    assert_eq!(b.bid(&id).unwrap().usdc_remaining, 90 * UNIT);
    assert_eq!(h.balance(&receipt, &holder), 50 * UNIT);
    assert_eq!(h.balance(&receipt, &lp), 0);
    assert_eq!(h.balance(&h.usdc, &holder), 0);
    assert_eq!(h.balance(&h.usdc, &h.book), 90 * UNIT);
    // With the fee removed the same fill succeeds.
    h.usdc().set_fee_bps(&0);
    assert_eq!(b.fill(&holder, &id, &(10 * UNIT), &0), 9 * UNIT);

    // Fee-taking receipt token: the LP would receive less than receipt_amount.
    let h2 = H::new();
    let receipt2 = h2.receipt_with_fee(7, 100);
    let lp2 = h2.lp(100 * UNIT);
    let holder2 = h2.holder(&receipt2, 50 * UNIT);
    let id2 = h2.book().post_bid(&lp2, &receipt2, &9_000, &(90 * UNIT));
    assert_eq!(
        h2.book().try_fill(&holder2, &id2, &(10 * UNIT), &0),
        Err(Ok(Error::TransferMismatch.into()))
    );
    assert_eq!(h2.book().bid(&id2).unwrap().usdc_remaining, 90 * UNIT);
    assert_eq!(h2.balance(&receipt2, &holder2), 50 * UNIT);
    assert_eq!(h2.balance(&receipt2, &lp2), 0);
    assert_eq!(h2.balance(&h2.usdc, &holder2), 0);
    assert_eq!(h2.balance(&h2.usdc, &h2.book), 90 * UNIT);
}

// ----------------------------------------------------------------- cancelling

#[test]
fn cancel_bid_refunds_remaining_and_only_owner_can_cancel() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(200 * UNIT);
    let other = h.lp(0);
    let holder = h.holder(&receipt, 100 * UNIT);
    let id = b.post_bid(&lp, &receipt, &9_000, &(100 * UNIT));
    // Fill 10 receipts -> 9 USDC spent, 91 USDC remaining.
    b.fill(&holder, &id, &(10 * UNIT), &0);
    assert_eq!(h.balance(&h.usdc, &lp), 100 * UNIT); // 200 - 100 escrow

    // Invariant 16: only the bid's LP can cancel.
    assert_eq!(
        b.try_cancel_bid(&other, &id),
        Err(Ok(Error::NotBidOwner.into()))
    );
    // Unknown bid.
    assert_eq!(
        b.try_cancel_bid(&lp, &(id + 1)),
        Err(Ok(Error::BidNotFound.into()))
    );

    let refund = b.cancel_bid(&lp, &id);
    assert_eq!(refund, 91 * UNIT);
    assert_eq!(
        h.events_of(&h.book),
        [events::BidCancelled {
            bid_id: id,
            lp: lp.clone(),
            refund: 91 * UNIT,
        }
        .to_xdr(&h.env, &h.book)]
    );
    assert_eq!(h.balance(&h.usdc, &lp), 191 * UNIT);
    assert_eq!(h.balance(&h.usdc, &h.book), 0);
    assert_eq!(
        b.bid(&id),
        Some(Bid {
            id,
            lp: lp.clone(),
            receipt: receipt.clone(),
            price_bps: 9_000,
            usdc_cap: 100 * UNIT,
            usdc_remaining: 0,
            created_at: T0,
            active: false,
        })
    );
    assert_eq!(b.book(&receipt).len(), 0);
    assert_eq!(b.best_bid(&receipt), None);
    // Cancelling twice or filling a cancelled bid is rejected.
    assert_eq!(
        b.try_cancel_bid(&lp, &id),
        Err(Ok(Error::BidNotActive.into()))
    );
    assert_eq!(
        b.try_fill(&holder, &id, &UNIT, &0),
        Err(Ok(Error::BidNotActive.into()))
    );
}

#[test]
fn cancel_bid_reverts_when_refund_is_short() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);
    let lp = h.lp(100 * UNIT);
    let id = b.post_bid(&lp, &receipt, &9_000, &(100 * UNIT));
    h.usdc().set_fee_bps(&100);
    assert_eq!(
        b.try_cancel_bid(&lp, &id),
        Err(Ok(Error::TransferMismatch.into()))
    );
    // Rolled back: still active in the book with full escrow.
    let bid = b.bid(&id).unwrap();
    assert!(bid.active);
    assert_eq!(bid.usdc_remaining, 100 * UNIT);
    assert_eq!(b.book(&receipt).len(), 1);
    assert_eq!(h.balance(&h.usdc, &h.book), 100 * UNIT);
    // With the fee removed the refund succeeds.
    h.usdc().set_fee_bps(&0);
    assert_eq!(b.cancel_bid(&lp, &id), 100 * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp), 100 * UNIT);
}

// --------------------------------------------------------------------- views

#[test]
fn book_views_and_pagination() {
    let h = H::new();
    let b = h.book();
    let receipt = h.receipt(7);

    // Unregistered receipt: empty views, no error.
    let unreg = h.unregistered_receipt(7);
    assert_eq!(b.book(&unreg).len(), 0);
    assert_eq!(b.best_bid(&unreg), None);
    assert_eq!(b.bids(&unreg, &0, &5).len(), 0);

    // Registered but empty.
    assert_eq!(b.book(&receipt).len(), 0);
    assert_eq!(b.best_bid(&receipt), None);
    assert_eq!(b.bids(&receipt, &0, &5).len(), 0);

    let lp = h.lp(1_000 * UNIT);
    let prices = [9_000u32, 9_500, 9_200, 9_500, 8_000, 9_900];
    let mut i = 0u32;
    while i < prices.len() as u32 {
        let id = b.post_bid(&lp, &receipt, &prices[i as usize], &UNIT);
        assert_eq!(id, (i + 1) as u64);
        i += 1;
    }
    // Expected order: 9900(#6), 9500(#2), 9500(#4), 9200(#3), 9000(#1), 8000(#5).
    let mut expected: Vec<u64> = Vec::new(&h.env);
    for id in [6u64, 2, 4, 3, 1, 5] {
        expected.push_back(id);
    }
    assert_eq!(b.book(&receipt), expected);

    let page1 = b.bids(&receipt, &0, &2);
    assert_eq!(page1.len(), 2);
    assert_eq!(page1.get(0).unwrap().id, 6);
    assert_eq!(page1.get(1).unwrap().id, 2);
    let page2 = b.bids(&receipt, &2, &2);
    assert_eq!(page2.len(), 2);
    assert_eq!(page2.get(0).unwrap().id, 4);
    assert_eq!(page2.get(1).unwrap().id, 3);
    let page3 = b.bids(&receipt, &4, &10);
    assert_eq!(page3.len(), 2);
    assert_eq!(page3.get(0).unwrap().id, 1);
    assert_eq!(page3.get(1).unwrap().id, 5);

    // Past the end, zero limit, and huge offset/limit -> empty.
    assert_eq!(b.bids(&receipt, &6, &2).len(), 0);
    assert_eq!(b.bids(&receipt, &0, &0).len(), 0);
    assert_eq!(b.bids(&receipt, &u32::MAX, &u32::MAX).len(), 0);
    // Oversized limit is clamped to the bids available from offset 4.
    assert_eq!(b.bids(&receipt, &4, &u32::MAX).len(), 2);
    assert_eq!(b.best_bid(&receipt).unwrap().id, 6);

    // Cancelling the best bid removes it from the book and pagination.
    let lp_of_best = b.bid(&6).unwrap().lp;
    b.cancel_bid(&lp_of_best, &6);
    assert_eq!(b.best_bid(&receipt).unwrap().id, 2);
    let all = b.bids(&receipt, &0, &10);
    assert_eq!(all.len(), 5);
    assert_eq!(all.get(0).unwrap().id, 2);
    assert_eq!(all.get(1).unwrap().id, 4);

    // A partially filled bid keeps its position at the top of the book.
    let holder = h.holder(&receipt, UNIT);
    let out = b.fill(&holder, &2, &(UNIT / 2), &0);
    assert_eq!(out, 4_750_000); // 0.5 receipts at 95% = 0.475 USDC
    assert_eq!(b.best_bid(&receipt).unwrap().id, 2);
    assert_eq!(b.bids(&receipt, &0, &10).get(0).unwrap().id, 2);
    assert_eq!(b.bid(&2).unwrap().usdc_remaining, UNIT - 4_750_000);
}

// ----------------------------------------------------------------- invariants

#[test]
fn invariant_13_escrow_conservation_across_operations() {
    let h = H::new();
    let b = h.book();
    let r1 = h.receipt(7);
    let r2 = h.receipt(6);
    let lp1 = h.lp(1_000 * UNIT);
    let lp2 = h.lp(1_000 * UNIT);
    let lp3 = h.lp(1_000 * UNIT);
    let holder1 = h.holder(&r1, 150 * UNIT);
    // r2 has 6 decimals: 100 receipts = 100 * 10^6 base units.
    let holder2 = h.holder(&r2, 100_000_000);

    // Post three bids across two receipts.
    let ids = [
        b.post_bid(&lp1, &r1, &9_500, &(95 * UNIT)),
        b.post_bid(&lp2, &r1, &9_000, &(100 * UNIT)),
        b.post_bid(&lp3, &r2, &8_500, &(50 * UNIT)),
    ];
    h.assert_escrow_conserved(&ids);

    // Partial fill on r1 bid 1: 20 receipts at 95% -> 19 USDC out.
    let out1 = b.fill(&holder1, &ids[0], &(20 * UNIT), &0);
    assert_eq!(out1, 19 * UNIT);
    assert_eq!(b.bid(&ids[0]).unwrap().usdc_remaining, 76 * UNIT);
    h.assert_escrow_conserved(&ids);

    // Partial fill on r2 bid 3: 10 receipts (6 dec) at 85% -> 8.5 USDC (7 dec).
    let out2 = b.fill(&holder2, &ids[2], &10_000_000, &0);
    assert_eq!(out2, 85_000_000);
    assert_eq!(
        b.bid(&ids[2]).unwrap().usdc_remaining,
        50 * UNIT - 85_000_000
    );
    h.assert_escrow_conserved(&ids);

    // Cancel r1 bid 2: full 100 USDC comes back.
    assert_eq!(b.cancel_bid(&lp2, &ids[1]), 100 * UNIT);
    h.assert_escrow_conserved(&ids);

    // Fully spend r1 bid 1: 80 receipts at 95% -> 76 USDC, exactly remaining.
    let out3 = b.fill(&holder1, &ids[0], &(80 * UNIT), &0);
    assert_eq!(out3, 76 * UNIT);
    assert!(!b.bid(&ids[0]).unwrap().active);
    h.assert_escrow_conserved(&ids);

    // Book balance is now exactly the remaining escrow of r2 bid 3.
    assert_eq!(
        h.balance(&h.usdc, &h.book),
        b.bid(&ids[2]).unwrap().usdc_remaining
    );
    assert_eq!(b.book(&r1).len(), 0);
    assert_eq!(b.book(&r2).len(), 1);
}

// -------------------------------------------------------- authorization trees

/// `post_bid` and `fill` call a token contract that performs its own
/// `require_auth` for the same address. An address's authorization tree
/// therefore contains the nested token call as a sub-invoke (this is the tree
/// a transaction simulation produces; the user still signs one auth entry per
/// address). These checks use strict `mock_auths` with the real trees - no
/// `mock_all_auths`.
#[test]
fn single_auth_tree_covers_nested_token_transfers() {
    let h = H::new();
    let b = h.book();
    let env = &h.env;

    // register_receipt: registrar at the root, no nested auth (decimals is a view).
    let receipt = h.unregistered_receipt(7);
    let reg_auth = MockAuthInvoke {
        contract: &h.book,
        fn_name: "register_receipt",
        args: (receipt.clone(),).into_val(env),
        sub_invokes: &[],
    };
    env.mock_auths(&[MockAuth {
        address: &h.registrar,
        invoke: &reg_auth,
    }]);
    b.register_receipt(&receipt);
    assert!(b.is_registered(&receipt));

    // An unrelated signer cannot register.
    let other_receipt = h.unregistered_receipt(7);
    let unrelated = Address::generate(env);
    let reg_auth2 = MockAuthInvoke {
        contract: &h.book,
        fn_name: "register_receipt",
        args: (other_receipt.clone(),).into_val(env),
        sub_invokes: &[],
    };
    env.mock_auths(&[MockAuth {
        address: &unrelated,
        invoke: &reg_auth2,
    }]);
    assert!(b.try_register_receipt(&other_receipt).is_err());
    assert!(!b.is_registered(&other_receipt));

    // MockToken mint/balance need no auth, so LPs and holders can be created now.
    let lp = h.lp(200 * UNIT);
    let holder = h.holder(&receipt, 100 * UNIT);

    // post_bid: LP's tree is book.post_bid -> usdc.transfer(lp -> book, cap).
    let cap = 90 * UNIT;
    let post_root_only = MockAuthInvoke {
        contract: &h.book,
        fn_name: "post_bid",
        args: (lp.clone(), receipt.clone(), 9_000u32, cap).into_val(env),
        sub_invokes: &[],
    };
    env.mock_auths(&[MockAuth {
        address: &lp,
        invoke: &post_root_only,
    }]);
    assert!(b.try_post_bid(&lp, &receipt, &9_000, &cap).is_err());
    assert_eq!(b.next_bid_id(), 1);

    let usdc_transfer = MockAuthInvoke {
        contract: &h.usdc,
        fn_name: "transfer",
        args: (lp.clone(), h.book.clone(), cap).into_val(env),
        sub_invokes: &[],
    };
    let post_auth = MockAuthInvoke {
        contract: &h.book,
        fn_name: "post_bid",
        args: (lp.clone(), receipt.clone(), 9_000u32, cap).into_val(env),
        sub_invokes: &[usdc_transfer],
    };
    env.mock_auths(&[MockAuth {
        address: &lp,
        invoke: &post_auth,
    }]);
    let id = b.post_bid(&lp, &receipt, &9_000, &cap);
    assert_eq!(id, 1);
    assert_eq!(h.balance(&h.usdc, &h.book), cap);
    assert_eq!(h.balance(&h.usdc, &lp), 110 * UNIT);

    // An unrelated signer cannot authorize the LP's post_bid, even with the
    // correct nested transfer shape.
    let unrelated2 = Address::generate(env);
    let usdc_transfer2 = MockAuthInvoke {
        contract: &h.usdc,
        fn_name: "transfer",
        args: (lp.clone(), h.book.clone(), cap).into_val(env),
        sub_invokes: &[],
    };
    let post_auth2 = MockAuthInvoke {
        contract: &h.book,
        fn_name: "post_bid",
        args: (lp.clone(), receipt.clone(), 9_000u32, cap).into_val(env),
        sub_invokes: &[usdc_transfer2],
    };
    env.mock_auths(&[MockAuth {
        address: &unrelated2,
        invoke: &post_auth2,
    }]);
    assert!(b.try_post_bid(&lp, &receipt, &9_000, &cap).is_err());

    // fill: holder's tree is book.fill -> receipt.transfer(holder -> lp, amount).
    // The book's own USDC payment needs no additional entry.
    let amount = 10 * UNIT;
    let fill_root_only = MockAuthInvoke {
        contract: &h.book,
        fn_name: "fill",
        args: (holder.clone(), id, amount, 0i128).into_val(env),
        sub_invokes: &[],
    };
    env.mock_auths(&[MockAuth {
        address: &holder,
        invoke: &fill_root_only,
    }]);
    assert!(b.try_fill(&holder, &id, &amount, &0).is_err());
    assert_eq!(b.bid(&id).unwrap().usdc_remaining, cap);

    let receipt_transfer = MockAuthInvoke {
        contract: &receipt,
        fn_name: "transfer",
        args: (holder.clone(), lp.clone(), amount).into_val(env),
        sub_invokes: &[],
    };
    let fill_auth = MockAuthInvoke {
        contract: &h.book,
        fn_name: "fill",
        args: (holder.clone(), id, amount, 9 * UNIT).into_val(env),
        sub_invokes: &[receipt_transfer],
    };
    env.mock_auths(&[MockAuth {
        address: &holder,
        invoke: &fill_auth,
    }]);
    let out = b.fill(&holder, &id, &amount, &(9 * UNIT));
    assert_eq!(out, 9 * UNIT);
    assert_eq!(h.balance(&receipt, &holder), 90 * UNIT);
    assert_eq!(h.balance(&receipt, &lp), 10 * UNIT);
    assert_eq!(h.balance(&h.usdc, &holder), 9 * UNIT);
    assert_eq!(b.bid(&id).unwrap().usdc_remaining, 81 * UNIT);

    // cancel_bid: only the LP's root auth; the book spends its own escrow.
    let cancel_auth = MockAuthInvoke {
        contract: &h.book,
        fn_name: "cancel_bid",
        args: (lp.clone(), id).into_val(env),
        sub_invokes: &[],
    };
    env.mock_auths(&[MockAuth {
        address: &lp,
        invoke: &cancel_auth,
    }]);
    let refund = b.cancel_bid(&lp, &id);
    assert_eq!(refund, 81 * UNIT);
    assert_eq!(h.balance(&h.usdc, &lp), 191 * UNIT);

    // Views need no authorization at all.
    env.mock_auths(&[]);
    assert_eq!(b.best_bid(&receipt), None);
    assert_eq!(b.next_bid_id(), 2);
    assert!(!b.bid(&id).unwrap().active);
}
