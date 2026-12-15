//! The epoch receipt: a deliberately unrestricted SEP-41 token.
//!
//! The interface shape follows SEP-41 v0.5.2 and the official `soroban-examples`
//! token example for Soroban SDK 30 (see `docs/SOURCES.md`). Unqueue-specific parts:
//! one deployment per epoch by the vault, vault-gated `mint` / `burn_for_vault`, and
//! an always-readable `total_supply` used for claim dust accounting.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, panic_with_error, token::TokenInterface,
    Address, Env, MuxedAddress, String,
};
use soroban_token_sdk::{events, metadata::TokenMetadata};

use crate::storage;

/// Errors returned by the receipt token.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Amount is negative where non-negative is required.
    InvalidAmount = 1,
    /// Holder balance is smaller than the amount being spent.
    InsufficientBalance = 2,
    /// Spender allowance is smaller than the amount being spent.
    InsufficientAllowance = 3,
    /// `approve` expiry is already in the past while amount > 0.
    InvalidExpiry = 4,
    /// Constructor decimals exceed 18.
    InvalidDecimals = 5,
    /// A supply or balance addition/subtraction left the `i128` range.
    Overflow = 6,
}

/// Emitted when the vault mints receipts for a deposit.
#[contractevent(topics = ["receipt_minted"])]
pub struct ReceiptMinted {
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub total_supply: i128,
}

/// Emitted when the vault burns receipts during a claim.
#[contractevent(topics = ["receipt_burned_for_vault"])]
pub struct ReceiptBurnedForVault {
    #[topic]
    pub from: Address,
    pub amount: i128,
    pub total_supply: i128,
}

#[contract]
pub struct EpochReceipt;

#[contractimpl]
impl EpochReceipt {
    /// Deploy one receipt token for an epoch. Called by the vault through the
    /// deployer with the constructor arguments; no auth is needed because
    /// deployment itself is the authorization.
    pub fn __constructor(
        e: Env,
        vault: Address,
        epoch: u64,
        decimals: u32,
        name: String,
        symbol: String,
    ) {
        if decimals > 18 {
            panic_with_error!(&e, Error::InvalidDecimals);
        }
        storage::bump_instance(&e);
        storage::set_vault(&e, &vault);
        storage::set_epoch(&e, epoch);
        storage::set_total_supply(&e, 0);
        storage::write_metadata(
            &e,
            TokenMetadata {
                decimal: decimals,
                name,
                symbol,
            },
        );
    }

    /// Address of the vault that may mint and burn-for-vault.
    pub fn vault(e: Env) -> Address {
        storage::bump_instance(&e);
        storage::vault(&e)
    }

    /// Epoch id this receipt settles in.
    pub fn epoch(e: Env) -> u64 {
        storage::bump_instance(&e);
        storage::epoch(&e)
    }

    /// Total outstanding receipts. Always equals the sum of all balances.
    pub fn total_supply(e: Env) -> i128 {
        storage::bump_instance(&e);
        storage::total_supply(&e)
    }

    /// Mint receipts to `to`. Auth: the vault. `amount` must be non-negative.
    /// Emits a SEP-41 `mint` event and `receipt_minted`.
    pub fn mint(e: Env, to: Address, amount: i128) {
        storage::require_vault(&e);
        if amount < 0 {
            panic_with_error!(&e, Error::InvalidAmount);
        }
        storage::add_supply(&e, amount);
        storage::receive_balance(&e, &to, amount);
        events::MintWithAmountOnly {
            to: to.clone(),
            amount,
        }
        .publish(&e);
        ReceiptMinted {
            to,
            amount,
            total_supply: storage::total_supply(&e),
        }
        .publish(&e);
    }

    /// Burn `amount` of `from`'s receipts when they claim their epoch payout.
    /// Auth: the vault. `amount` must be positive. Emits a SEP-41 `burn` event and
    /// `receipt_burned_for_vault`.
    pub fn burn_for_vault(e: Env, from: Address, amount: i128) {
        storage::require_vault(&e);
        if amount <= 0 {
            panic_with_error!(&e, Error::InvalidAmount);
        }
        storage::spend_balance(&e, &from, amount);
        storage::sub_supply(&e, amount);
        events::Burn {
            from: from.clone(),
            amount,
        }
        .publish(&e);
        ReceiptBurnedForVault {
            from,
            amount,
            total_supply: storage::total_supply(&e),
        }
        .publish(&e);
    }
}

#[contractimpl(contracttrait)]
impl TokenInterface for EpochReceipt {
    fn allowance(e: Env, from: Address, spender: Address) -> i128 {
        storage::bump_instance(&e);
        storage::read_allowance(&e, &from, &spender).amount
    }

    fn approve(e: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        check_non_negative(&e, amount);
        storage::bump_instance(&e);
        storage::write_allowance(&e, &from, &spender, amount, live_until_ledger);
        events::Approve {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&e);
    }

    fn balance(e: Env, id: Address) -> i128 {
        storage::bump_instance(&e);
        storage::read_balance(&e, &id)
    }

    fn transfer(e: Env, from: Address, to_muxed: MuxedAddress, amount: i128) {
        from.require_auth();
        check_non_negative(&e, amount);
        storage::bump_instance(&e);
        let to = to_muxed.address();
        storage::spend_balance(&e, &from, amount);
        storage::receive_balance(&e, &to, amount);
        events::Transfer {
            from,
            to,
            to_muxed_id: to_muxed.id(),
            amount,
        }
        .publish(&e);
    }

    fn transfer_from(e: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        check_non_negative(&e, amount);
        storage::bump_instance(&e);
        storage::spend_allowance(&e, &from, &spender, amount);
        storage::spend_balance(&e, &from, amount);
        storage::receive_balance(&e, &to, amount);
        events::Transfer {
            from,
            to,
            // `transfer_from` does not support a muxed destination (SEP-41).
            to_muxed_id: None,
            amount,
        }
        .publish(&e);
    }

    fn burn(e: Env, from: Address, amount: i128) {
        from.require_auth();
        check_non_negative(&e, amount);
        storage::bump_instance(&e);
        storage::spend_balance(&e, &from, amount);
        storage::sub_supply(&e, amount);
        events::Burn { from, amount }.publish(&e);
    }

    fn burn_from(e: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        check_non_negative(&e, amount);
        storage::bump_instance(&e);
        storage::spend_allowance(&e, &from, &spender, amount);
        storage::spend_balance(&e, &from, amount);
        storage::sub_supply(&e, amount);
        events::Burn { from, amount }.publish(&e);
    }

    fn decimals(e: Env) -> u32 {
        storage::bump_instance(&e);
        storage::decimals(&e)
    }

    fn name(e: Env) -> String {
        storage::bump_instance(&e);
        storage::name(&e)
    }

    fn symbol(e: Env) -> String {
        storage::bump_instance(&e);
        storage::symbol(&e)
    }
}

fn check_non_negative(e: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(e, Error::InvalidAmount);
    }
}
