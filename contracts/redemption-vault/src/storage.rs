//! Storage helpers for the redemption vault.
//!
//! Instance storage holds configuration and small global state (bumped on every
//! entrypoint); epoch records are persistent and bumped whenever they are read or
//! written.

use soroban_sdk::{contracttype, panic_with_error, Env};

use unqueue_common::ttl::{TTL_EXTEND, TTL_THRESHOLD};

use crate::errors::Error;
use crate::types::{Config, Epoch, Nav};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    Paused,
    Nav,
    OpenEpoch,
    NextEpochId,
    UnfundedUnits,
    Epoch(u64),
}

pub fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

pub fn config(e: &Env) -> Config {
    e.storage()
        .instance()
        .get(&DataKey::Config)
        .unwrap_or_else(|| panic_with_error!(e, Error::InvalidConfig))
}

pub fn set_config(e: &Env, config: &Config) {
    e.storage().instance().set(&DataKey::Config, config);
}

pub fn paused(e: &Env) -> bool {
    e.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

pub fn set_paused(e: &Env, paused: bool) {
    e.storage().instance().set(&DataKey::Paused, &paused);
}

pub fn nav(e: &Env) -> Option<Nav> {
    e.storage().instance().get(&DataKey::Nav)
}

pub fn set_nav(e: &Env, nav: &Nav) {
    e.storage().instance().set(&DataKey::Nav, nav);
}

pub fn open_epoch(e: &Env) -> Option<u64> {
    // Storage `get` is itself `Option`-valued for key presence, so an `Option<u64>`
    // value must be decoded as `Option<Option<u64>>` and flattened. Decoding the
    // stored `None` (XDR Void) as `u64` would fail with `UnexpectedType`.
    let stored: Option<Option<u64>> = e.storage().instance().get(&DataKey::OpenEpoch);
    stored.flatten()
}

pub fn set_open_epoch(e: &Env, id: Option<u64>) {
    e.storage().instance().set(&DataKey::OpenEpoch, &id);
}

pub fn next_epoch_id(e: &Env) -> u64 {
    e.storage()
        .instance()
        .get(&DataKey::NextEpochId)
        .unwrap_or(1)
}

pub fn set_next_epoch_id(e: &Env, id: u64) {
    e.storage().instance().set(&DataKey::NextEpochId, &id);
}

pub fn unfunded_units(e: &Env) -> i128 {
    e.storage()
        .instance()
        .get(&DataKey::UnfundedUnits)
        .unwrap_or(0)
}

pub fn set_unfunded_units(e: &Env, units: i128) {
    e.storage().instance().set(&DataKey::UnfundedUnits, &units);
}

pub fn epoch(e: &Env, id: u64) -> Option<Epoch> {
    let key = DataKey::Epoch(id);
    let value = e.storage().persistent().get::<_, Epoch>(&key);
    if value.is_some() {
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
    value
}

pub fn get_epoch(e: &Env, id: u64) -> Epoch {
    epoch(e, id).unwrap_or_else(|| panic_with_error!(e, Error::EpochNotFound))
}

pub fn save_epoch(e: &Env, value: &Epoch) {
    let key = DataKey::Epoch(value.id);
    e.storage().persistent().set(&key, value);
    e.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}
