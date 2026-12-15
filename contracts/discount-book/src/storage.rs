//! Storage helpers for the discount book.
//!
//! Instance storage holds small global state (bumped on every entrypoint);
//! markets and bids are persistent and bumped whenever they are read or written.

use soroban_sdk::{contracttype, panic_with_error, Address, Env};

use unqueue_common::ttl::{TTL_EXTEND, TTL_THRESHOLD};

use crate::errors::Error;
use crate::types::{Bid, Market};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Usdc,
    UsdcDecimals,
    Registrar,
    NextBidId,
}

/// Key for `Market(receipt)`: the presence of the entry marks the receipt as
/// registered.
#[contracttype]
#[derive(Clone)]
pub enum ReceiptKey {
    Market(Address),
}

/// Key for `Bid(id)`.
#[contracttype]
#[derive(Clone)]
pub enum BidKey {
    Bid(u64),
}

pub fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

pub fn usdc(e: &Env) -> Address {
    e.storage()
        .instance()
        .get(&DataKey::Usdc)
        .unwrap_or_else(|| panic_with_error!(e, Error::InvalidConfig))
}

pub fn set_usdc(e: &Env, usdc: &Address) {
    e.storage().instance().set(&DataKey::Usdc, usdc);
}

pub fn usdc_decimals(e: &Env) -> u32 {
    e.storage()
        .instance()
        .get(&DataKey::UsdcDecimals)
        .unwrap_or_else(|| panic_with_error!(e, Error::InvalidConfig))
}

pub fn set_usdc_decimals(e: &Env, decimals: u32) {
    e.storage()
        .instance()
        .set(&DataKey::UsdcDecimals, &decimals);
}

pub fn registrar(e: &Env) -> Address {
    e.storage()
        .instance()
        .get(&DataKey::Registrar)
        .unwrap_or_else(|| panic_with_error!(e, Error::InvalidConfig))
}

pub fn set_registrar(e: &Env, registrar: &Address) {
    e.storage().instance().set(&DataKey::Registrar, registrar);
}

pub fn next_bid_id(e: &Env) -> u64 {
    e.storage().instance().get(&DataKey::NextBidId).unwrap_or(1)
}

pub fn set_next_bid_id(e: &Env, id: u64) {
    e.storage().instance().set(&DataKey::NextBidId, &id);
}

/// Market of a registered receipt, or `None` when the receipt is unregistered.
pub fn market(e: &Env, receipt: &Address) -> Option<Market> {
    let key = ReceiptKey::Market(receipt.clone());
    let value: Option<Market> = e.storage().persistent().get(&key);
    if value.is_some() {
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
    value
}

pub fn get_market(e: &Env, receipt: &Address) -> Market {
    market(e, receipt).unwrap_or_else(|| panic_with_error!(e, Error::NotRegistered))
}

pub fn save_market(e: &Env, receipt: &Address, value: &Market) {
    let key = ReceiptKey::Market(receipt.clone());
    e.storage().persistent().set(&key, value);
    e.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn is_registered(e: &Env, receipt: &Address) -> bool {
    // Presence check only; no need to deserialize the market for a view.
    let key = ReceiptKey::Market(receipt.clone());
    let exists = e.storage().persistent().has(&key);
    if exists {
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
    exists
}

pub fn bid(e: &Env, id: u64) -> Option<Bid> {
    let key = BidKey::Bid(id);
    let value: Option<Bid> = e.storage().persistent().get(&key);
    if value.is_some() {
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
    value
}

pub fn get_bid(e: &Env, id: u64) -> Bid {
    bid(e, id).unwrap_or_else(|| panic_with_error!(e, Error::BidNotFound))
}

pub fn save_bid(e: &Env, value: &Bid) {
    let key = BidKey::Bid(value.id);
    e.storage().persistent().set(&key, value);
    e.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}
