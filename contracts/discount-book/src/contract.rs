//! The Unqueue discount book.
//!
//! An open, USDC-escrowed bid book for Unqueue epoch receipts. LPs escrow USDC
//! behind a price (basis points of par); receipt holders sell to the best bids
//! without needing the issuer's approval. See `docs/ARCHITECTURE.md` §6 for the
//! full specification, storage layout, pricing formula and invariants.

use soroban_sdk::{contract, contractimpl, panic_with_error, token, Address, Env, Vec};
use unqueue_common::math::{mul_div_floor, pow10};

use crate::errors::Error;
use crate::events;
use crate::storage;
use crate::types::{Bid, Market};

/// Maximum decimals accepted for USDC and for registered receipt tokens.
const MAX_DECIMALS: u32 = 18;
/// Basis-point denominator: `10_000` bps = 100% of par.
const BPS_DENOMINATOR: i128 = 10_000;
/// Highest valid bid price: 100% of par.
const MAX_PRICE_BPS: u32 = 10_000;

#[contract]
pub struct DiscountBook;

#[contractimpl]
impl DiscountBook {
    /// Configure the book. No auth: deployment is the authorization.
    ///
    /// `usdc` is the escrow token; its decimals are read once and stored.
    /// `registrar` is the only address allowed to register receipt tokens.
    /// Neither may be the book itself, and `usdc.decimals()` must be `<= 18`.
    pub fn __constructor(e: Env, usdc: Address, registrar: Address) {
        storage::bump_instance(&e);
        let me = e.current_contract_address();
        if usdc == me || registrar == me {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        let decimals = token::TokenClient::new(&e, &usdc).decimals();
        if decimals > MAX_DECIMALS {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        storage::set_usdc(&e, &usdc);
        storage::set_usdc_decimals(&e, decimals);
        storage::set_registrar(&e, &registrar);
        storage::set_next_bid_id(&e, 1);
    }

    // ------------------------------------------------------------------ views

    /// USDC token used for escrow and fills.
    pub fn usdc(e: Env) -> Address {
        storage::bump_instance(&e);
        storage::usdc(&e)
    }

    /// Address allowed to register receipt tokens.
    pub fn registrar(e: Env) -> Address {
        storage::bump_instance(&e);
        storage::registrar(&e)
    }

    /// Id the next `post_bid` will use (ids start at 1).
    pub fn next_bid_id(e: Env) -> u64 {
        storage::bump_instance(&e);
        storage::next_bid_id(&e)
    }

    /// True once `receipt` has been registered by the registrar.
    pub fn is_registered(e: Env, receipt: Address) -> bool {
        storage::bump_instance(&e);
        storage::is_registered(&e, &receipt)
    }

    /// A bid by id (active or historical), or `None` if the id does not exist.
    pub fn bid(e: Env, bid_id: u64) -> Option<Bid> {
        storage::bump_instance(&e);
        storage::bid(&e, bid_id)
    }

    /// Active bid ids of `receipt` in book order. Returns an empty vector for an
    /// unregistered receipt (check `is_registered` to tell the two apart).
    pub fn book(e: Env, receipt: Address) -> Vec<u64> {
        storage::bump_instance(&e);
        match storage::market(&e, &receipt) {
            Some(m) => m.bids,
            None => Vec::new(&e),
        }
    }

    /// Highest-priced active bid of `receipt` (earliest id on ties), or `None`.
    pub fn best_bid(e: Env, receipt: Address) -> Option<Bid> {
        storage::bump_instance(&e);
        let m = storage::market(&e, &receipt)?;
        let id = m.bids.first()?;
        storage::bid(&e, id)
    }

    /// Active bids of `receipt` in book order, paginated by `offset` and `limit`.
    /// Returns an empty vector for an unregistered receipt or past the end.
    pub fn bids(e: Env, receipt: Address, offset: u32, limit: u32) -> Vec<Bid> {
        storage::bump_instance(&e);
        let mut out = Vec::new(&e);
        if limit == 0 {
            return out;
        }
        let Some(m) = storage::market(&e, &receipt) else {
            return out;
        };
        let len = m.bids.len();
        let end = offset.saturating_add(limit).min(len);
        let mut i = offset;
        while i < end {
            if let Some(id) = m.bids.get(i) {
                if let Some(b) = storage::bid(&e, id) {
                    out.push_back(b);
                }
            }
            i += 1;
        }
        out
    }

    /// USDC out for selling `receipt_amount` base units into `bid_id`, rounded
    /// down to the base unit of USDC, or `None` if the bid does not exist, the
    /// amount is not positive, or the computation overflows. Works for inactive
    /// bids too (it is a pure price quote; `fill` still rejects inactive bids).
    pub fn quote(e: Env, bid_id: u64, receipt_amount: i128) -> Option<i128> {
        storage::bump_instance(&e);
        let bid = storage::bid(&e, bid_id)?;
        let m = storage::market(&e, &bid.receipt)?;
        let usdc_decimals = storage::usdc_decimals(&e);
        compute_quote(&e, usdc_decimals, m.decimals, bid.price_bps, receipt_amount)
    }

    // ------------------------------------------------------------------ admin

    /// Register a receipt token so LPs can post bids on it.
    ///
    /// Auth: `registrar`. Checks: not already registered; `receipt.decimals() <= 18`.
    /// Effects: stores a market with the receipt decimals and an empty book.
    /// Emits `receipt_registered`.
    pub fn register_receipt(e: Env, receipt: Address) {
        storage::bump_instance(&e);
        storage::registrar(&e).require_auth();
        if storage::is_registered(&e, &receipt) {
            panic_with_error!(&e, Error::AlreadyRegistered);
        }
        let decimals = token::TokenClient::new(&e, &receipt).decimals();
        if decimals > MAX_DECIMALS {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        storage::save_market(
            &e,
            &receipt,
            &Market {
                decimals,
                bids: Vec::new(&e),
            },
        );
        events::ReceiptRegistered { receipt }.publish(&e);
    }

    // -------------------------------------------------------------------- LPs

    /// Escrow `usdc_cap` USDC behind a bid to buy `receipt` at `price_bps` of par.
    ///
    /// Auth: `lp` (its authorization tree also covers the nested USDC transfer).
    /// Checks: receipt registered; `1 <= price_bps <= 10_000`; `usdc_cap > 0`.
    /// Effects: assigns the next bid id, stores the bid, inserts it into the
    /// receipt's book in `(price_bps desc, id asc)` order, transfers `usdc_cap`
    /// USDC from `lp` to the book (balance-delta checked). Emits `bid_posted`.
    /// Returns the new bid id.
    pub fn post_bid(e: Env, lp: Address, receipt: Address, price_bps: u32, usdc_cap: i128) -> u64 {
        lp.require_auth();
        storage::bump_instance(&e);
        if price_bps == 0 || price_bps > MAX_PRICE_BPS {
            panic_with_error!(&e, Error::InvalidPrice);
        }
        if usdc_cap <= 0 {
            panic_with_error!(&e, Error::InvalidAmount);
        }
        let mut m = storage::get_market(&e, &receipt);
        let id = storage::next_bid_id(&e);
        let next = id
            .checked_add(1)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        let now = e.ledger().timestamp();

        // Effects first: the transfer below reverts atomically if anything fails.
        storage::set_next_bid_id(&e, next);
        let bid = Bid {
            id,
            lp: lp.clone(),
            receipt: receipt.clone(),
            price_bps,
            usdc_cap,
            usdc_remaining: usdc_cap,
            created_at: now,
            active: true,
        };
        storage::save_bid(&e, &bid);
        insert_bid(&e, &mut m, id, price_bps);
        storage::save_market(&e, &receipt, &m);

        // Escrow USDC from the LP into the book (balance-delta checked).
        let me = e.current_contract_address();
        let usdc = token::TokenClient::new(&e, &storage::usdc(&e));
        let before = usdc.balance(&me);
        usdc.transfer(&lp, &me, &usdc_cap);
        let after = usdc.balance(&me);
        if after.checked_sub(before) != Some(usdc_cap) {
            panic_with_error!(&e, Error::TransferMismatch);
        }

        events::BidPosted {
            bid_id: id,
            lp,
            receipt,
            price_bps,
            usdc_cap,
        }
        .publish(&e);
        id
    }

    /// Cancel an active bid and refund its unspent escrow.
    ///
    /// Auth: `lp` (the bid's owner). Checks: bid exists and is active; `bid.lp == lp`.
    /// Effects: marks the bid inactive with `usdc_remaining = 0`, removes it from
    /// the book, refunds the unspent escrow to `lp` (balance-delta checked; skipped
    /// when zero). Emits `bid_cancelled`. Returns the refunded amount.
    pub fn cancel_bid(e: Env, lp: Address, bid_id: u64) -> i128 {
        lp.require_auth();
        storage::bump_instance(&e);
        let mut bid = storage::get_bid(&e, bid_id);
        if !bid.active {
            panic_with_error!(&e, Error::BidNotActive);
        }
        if bid.lp != lp {
            panic_with_error!(&e, Error::NotBidOwner);
        }
        let refund = bid.usdc_remaining;
        let mut m = storage::get_market(&e, &bid.receipt);

        // Effects first: the refund below reverts atomically if anything fails.
        bid.active = false;
        bid.usdc_remaining = 0;
        storage::save_bid(&e, &bid);
        remove_bid(&e, &mut m, bid_id);
        storage::save_market(&e, &bid.receipt, &m);

        if refund > 0 {
            let me = e.current_contract_address();
            let usdc = token::TokenClient::new(&e, &storage::usdc(&e));
            let before = usdc.balance(&lp);
            usdc.transfer(&me, &lp, &refund);
            let after = usdc.balance(&lp);
            if after.checked_sub(before) != Some(refund) {
                panic_with_error!(&e, Error::TransferMismatch);
            }
        }

        events::BidCancelled { bid_id, lp, refund }.publish(&e);
        refund
    }

    // ----------------------------------------------------------------- holders

    /// Sell `receipt_amount` receipts into an active bid at the bid's price.
    ///
    /// Auth: `holder` (its authorization tree also covers the nested receipt
    /// transfer when `holder != bid.lp`). Checks: bid exists and is active;
    /// `receipt_amount > 0`; `min_usdc_out >= 0`; `out = quote(bid, receipt_amount)`
    /// fits in `i128` (`Overflow`), is positive (`ZeroOutput`), does not exceed the
    /// remaining escrow (`ExceedsCap`), and is at least `min_usdc_out` (`Slippage`).
    /// Effects: reduces `usdc_remaining`; a bid whose escrow reaches zero becomes
    /// inactive and leaves the book; transfers `receipt_amount` receipts from
    /// `holder` to the LP (skipped when the holder is the LP itself) and `out` USDC
    /// from the book to `holder`, both balance-delta checked. Emits `filled`.
    /// Returns the USDC paid out.
    pub fn fill(
        e: Env,
        holder: Address,
        bid_id: u64,
        receipt_amount: i128,
        min_usdc_out: i128,
    ) -> i128 {
        holder.require_auth();
        storage::bump_instance(&e);
        let mut bid = storage::get_bid(&e, bid_id);
        if !bid.active {
            panic_with_error!(&e, Error::BidNotActive);
        }
        if receipt_amount <= 0 || min_usdc_out < 0 {
            panic_with_error!(&e, Error::InvalidAmount);
        }
        let mut m = storage::get_market(&e, &bid.receipt);
        let usdc_decimals = storage::usdc_decimals(&e);
        let out = compute_quote(&e, usdc_decimals, m.decimals, bid.price_bps, receipt_amount)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        if out == 0 {
            panic_with_error!(&e, Error::ZeroOutput);
        }
        if out > bid.usdc_remaining {
            panic_with_error!(&e, Error::ExceedsCap);
        }
        if out < min_usdc_out {
            panic_with_error!(&e, Error::Slippage);
        }

        // Effects first: the transfers below revert atomically if anything fails.
        bid.usdc_remaining -= out;
        let remaining = bid.usdc_remaining;
        if remaining == 0 {
            bid.active = false;
            remove_bid(&e, &mut m, bid_id);
            storage::save_market(&e, &bid.receipt, &m);
        }
        storage::save_bid(&e, &bid);

        // Receipts holder -> LP. Self-fills are a no-op for receipts.
        if holder != bid.lp {
            let receipt = token::TokenClient::new(&e, &bid.receipt);
            let before = receipt.balance(&bid.lp);
            receipt.transfer(&holder, &bid.lp, &receipt_amount);
            let after = receipt.balance(&bid.lp);
            if after.checked_sub(before) != Some(receipt_amount) {
                panic_with_error!(&e, Error::TransferMismatch);
            }
        }

        // USDC book -> holder.
        let me = e.current_contract_address();
        let usdc = token::TokenClient::new(&e, &storage::usdc(&e));
        let before = usdc.balance(&holder);
        usdc.transfer(&me, &holder, &out);
        let after = usdc.balance(&holder);
        if after.checked_sub(before) != Some(out) {
            panic_with_error!(&e, Error::TransferMismatch);
        }

        events::Filled {
            bid_id,
            holder,
            lp: bid.lp,
            receipt: bid.receipt,
            receipt_amount,
            usdc_out: out,
            usdc_remaining: remaining,
        }
        .publish(&e);
        out
    }
}

// ---------------------------------------------------------------------- helpers

/// `floor(receipt_amount * price_bps * 10^usdc_dec / (10_000 * 10^receipt_dec))`.
///
/// Rearranged into a single 256-bit `mul_div_floor` so there is exactly one
/// rounding step (down, in favor of the LP). Returns `None` for non-positive
/// amounts, an invalid price, or overflow.
fn compute_quote(
    e: &Env,
    usdc_decimals: u32,
    receipt_decimals: u32,
    price_bps: u32,
    receipt_amount: i128,
) -> Option<i128> {
    if receipt_amount <= 0 || price_bps == 0 || price_bps > MAX_PRICE_BPS {
        return None;
    }
    let price = price_bps as i128;
    if usdc_decimals >= receipt_decimals {
        let scale = pow10(usdc_decimals - receipt_decimals)?;
        let numerator = price.checked_mul(scale)?;
        mul_div_floor(e, receipt_amount, numerator, BPS_DENOMINATOR)
    } else {
        let scale = pow10(receipt_decimals - usdc_decimals)?;
        let denominator = BPS_DENOMINATOR.checked_mul(scale)?;
        mul_div_floor(e, receipt_amount, price, denominator)
    }
}

/// Book order: higher `price_bps` first; on ties the smaller (earlier) bid id first.
fn comes_before(price_a: u32, id_a: u64, price_b: u32, id_b: u64) -> bool {
    price_a > price_b || (price_a == price_b && id_a < id_b)
}

/// Insert `new_id` at its sorted position. New ids are always larger than all
/// existing ids, so a new bid goes after every bid with the same price.
fn insert_bid(e: &Env, market: &mut Market, new_id: u64, new_price: u32) {
    let len = market.bids.len();
    let mut pos = len;
    let mut i = 0u32;
    while i < len {
        if let Some(existing_id) = market.bids.get(i) {
            if let Some(existing) = storage::bid(e, existing_id) {
                if comes_before(new_price, new_id, existing.price_bps, existing.id) {
                    pos = i;
                    break;
                }
            }
        }
        i += 1;
    }
    if pos == len {
        market.bids.push_back(new_id);
    } else {
        market.bids.insert(pos, new_id);
    }
}

/// Remove `bid_id` from the sorted book.
fn remove_bid(e: &Env, market: &mut Market, bid_id: u64) {
    let len = market.bids.len();
    let mut i = 0u32;
    while i < len {
        if market.bids.get(i) == Some(bid_id) {
            market.bids.remove(i);
            return;
        }
        i += 1;
    }
    // Internal invariant: every active bid id is in its receipt's book.
    panic_with_error!(e, Error::BidNotFound);
}
