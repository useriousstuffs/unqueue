//! Minimal client interface of an `epoch-receipt` token, as used by the vault.
//!
//! The vault is compiled independently of the receipt Wasm, so it declares only the
//! entrypoints it calls. Standard SEP-41 entrypoints used by the vault are covered
//! here (`balance`, `mint`, `burn_for_vault`, `total_supply`).

use soroban_sdk::{contractclient, Address, Env};

#[contractclient(name = "ReceiptClient")]
pub trait ReceiptInterface {
    fn mint(env: Env, to: Address, amount: i128);
    fn burn_for_vault(env: Env, from: Address, amount: i128);
    fn balance(env: Env, id: Address) -> i128;
    fn total_supply(env: Env) -> i128;
}
