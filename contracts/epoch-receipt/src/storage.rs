//! Storage helpers for the epoch receipt token.
//!
//! Layout:
//! - instance: vault address, epoch id, total supply, ledger metadata (`TokenUtils`)
//! - persistent: holder balances
//! - temporary: allowances (expiry is a ledger sequence, per SEP-41)

use soroban_sdk::{contracttype, panic_with_error, Address, Env, String};
use soroban_token_sdk::metadata::TokenMetadata;
use soroban_token_sdk::TokenUtils;
use unqueue_common::ttl::{TTL_EXTEND, TTL_THRESHOLD};

use crate::contract::Error;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Vault,
    Epoch,
    TotalSupply,
    Balance(Address),
    Allowance(AllowanceKey),
}

#[contracttype]
#[derive(Clone)]
pub struct AllowanceKey {
    pub from: Address,
    pub spender: Address,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AllowanceValue {
    pub amount: i128,
    pub live_until_ledger: u32,
}

pub fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

pub fn set_vault(e: &Env, vault: &Address) {
    e.storage().instance().set(&DataKey::Vault, vault);
}

pub fn vault(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::Vault).unwrap()
}

/// Requires authorization from the vault and refreshes the instance lifetime.
pub fn require_vault(e: &Env) {
    vault(e).require_auth();
    bump_instance(e);
}

pub fn set_epoch(e: &Env, epoch: u64) {
    e.storage().instance().set(&DataKey::Epoch, &epoch);
}

pub fn epoch(e: &Env) -> u64 {
    e.storage().instance().get(&DataKey::Epoch).unwrap()
}

pub fn total_supply(e: &Env) -> i128 {
    e.storage()
        .instance()
        .get(&DataKey::TotalSupply)
        .unwrap_or(0)
}

pub fn set_total_supply(e: &Env, supply: i128) {
    e.storage().instance().set(&DataKey::TotalSupply, &supply);
}

pub fn add_supply(e: &Env, amount: i128) {
    let next = total_supply(e)
        .checked_add(amount)
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow));
    set_total_supply(e, next);
}

pub fn sub_supply(e: &Env, amount: i128) {
    let next = total_supply(e)
        .checked_sub(amount)
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow));
    set_total_supply(e, next);
}

pub fn read_balance(e: &Env, addr: &Address) -> i128 {
    let key = DataKey::Balance(addr.clone());
    match e.storage().persistent().get::<_, i128>(&key) {
        Some(balance) => {
            e.storage()
                .persistent()
                .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
            balance
        }
        None => 0,
    }
}

fn write_balance(e: &Env, addr: &Address, amount: i128) {
    let key = DataKey::Balance(addr.clone());
    e.storage().persistent().set(&key, &amount);
    e.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn receive_balance(e: &Env, addr: &Address, amount: i128) {
    let balance = read_balance(e, addr);
    let next = balance
        .checked_add(amount)
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow));
    write_balance(e, addr, next);
}

pub fn spend_balance(e: &Env, addr: &Address, amount: i128) {
    let balance = read_balance(e, addr);
    if balance < amount {
        panic_with_error!(e, Error::InsufficientBalance);
    }
    // `balance >= amount >= 0`, so the subtraction cannot underflow.
    write_balance(e, addr, balance - amount);
}

pub fn read_allowance(e: &Env, from: &Address, spender: &Address) -> AllowanceValue {
    let key = DataKey::Allowance(AllowanceKey {
        from: from.clone(),
        spender: spender.clone(),
    });
    match e.storage().temporary().get::<_, AllowanceValue>(&key) {
        Some(value) if value.live_until_ledger < e.ledger().sequence() => AllowanceValue {
            amount: 0,
            live_until_ledger: value.live_until_ledger,
        },
        Some(value) => value,
        None => AllowanceValue {
            amount: 0,
            live_until_ledger: 0,
        },
    }
}

pub fn write_allowance(
    e: &Env,
    from: &Address,
    spender: &Address,
    amount: i128,
    live_until_ledger: u32,
) {
    let sequence = e.ledger().sequence();
    if amount > 0 && live_until_ledger < sequence {
        panic_with_error!(e, Error::InvalidExpiry);
    }
    let key = DataKey::Allowance(AllowanceKey {
        from: from.clone(),
        spender: spender.clone(),
    });
    e.storage().temporary().set(
        &key,
        &AllowanceValue {
            amount,
            live_until_ledger,
        },
    );
    if amount > 0 {
        let live_for = live_until_ledger - sequence;
        e.storage().temporary().extend_ttl(&key, live_for, live_for);
    }
}

pub fn spend_allowance(e: &Env, from: &Address, spender: &Address, amount: i128) {
    let allowance = read_allowance(e, from, spender);
    if allowance.amount < amount {
        panic_with_error!(e, Error::InsufficientAllowance);
    }
    if amount > 0 {
        write_allowance(
            e,
            from,
            spender,
            allowance.amount - amount,
            allowance.live_until_ledger,
        );
    }
}

pub fn write_metadata(e: &Env, metadata: TokenMetadata) {
    TokenUtils::new(e).metadata().set_metadata(&metadata);
}

pub fn decimals(e: &Env) -> u32 {
    TokenUtils::new(e).metadata().get_metadata().decimal
}

pub fn name(e: &Env) -> String {
    TokenUtils::new(e).metadata().get_metadata().name
}

pub fn symbol(e: &Env) -> String {
    TokenUtils::new(e).metadata().get_metadata().symbol
}
