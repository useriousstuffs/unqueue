#![cfg(test)]

use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::{Address, Env, String};

use crate::{EpochReceipt, EpochReceiptClient, Error};

fn deploy(env: &Env) -> (Address, Address) {
    let vault = Address::generate(env);
    let id = env.register(
        EpochReceipt,
        (
            &vault,
            3u64,
            7u32,
            String::from_str(env, "Unqueue TBILL Receipt #3"),
            String::from_str(env, "uTBILL-3"),
        ),
    );
    (vault, id)
}

fn deploy_mocked(env: &Env) -> (Address, Address, EpochReceiptClient<'static>) {
    env.mock_all_auths();
    let (vault, id) = deploy(env);
    let client = EpochReceiptClient::new(env, &id);
    (vault, id, client)
}

#[test]
fn constructor_sets_metadata_and_views() {
    let env = Env::default();
    let (vault, id) = deploy(&env);
    let client = EpochReceiptClient::new(&env, &id);

    assert_eq!(client.vault(), vault);
    assert_eq!(client.epoch(), 3);
    assert_eq!(client.decimals(), 7);
    assert_eq!(
        client.name(),
        String::from_str(&env, "Unqueue TBILL Receipt #3")
    );
    assert_eq!(client.symbol(), String::from_str(&env, "uTBILL-3"));
    assert_eq!(client.total_supply(), 0);
    assert_eq!(client.balance(&vault), 0);
}

#[test]
#[should_panic]
fn constructor_rejects_more_than_eighteen_decimals() {
    let env = Env::default();
    let vault = Address::generate(&env);
    env.register(
        EpochReceipt,
        (
            &vault,
            1u64,
            19u32,
            String::from_str(&env, "bad"),
            String::from_str(&env, "BAD"),
        ),
    );
}

#[test]
fn vault_mints_and_burns_for_vault() {
    let env = Env::default();
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);

    client.mint(&holder, &1_000);
    assert_eq!(client.balance(&holder), 1_000);
    assert_eq!(client.total_supply(), 1_000);

    client.burn_for_vault(&holder, &400);
    assert_eq!(client.balance(&holder), 600);
    assert_eq!(client.total_supply(), 600);
}

#[test]
fn mint_and_burn_for_vault_require_vault_auth() {
    let env = Env::default();
    let (_vault, id) = deploy(&env);
    let client = EpochReceiptClient::new(&env, &id);
    let holder = Address::generate(&env);

    // Nobody has authorized the vault, so both vault-only entrypoints must fail.
    assert!(client.try_mint(&holder, &1_000).is_err());
    assert!(client.try_burn_for_vault(&holder, &1).is_err());
    assert_eq!(client.total_supply(), 0);
}

#[test]
fn mint_rejects_negative_amount() {
    let env = Env::default();
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);

    assert_eq!(
        client.try_mint(&holder, &-1),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(client.total_supply(), 0);
}

#[test]
fn burn_for_vault_rejects_non_positive_amount() {
    let env = Env::default();
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    client.mint(&holder, &10);

    assert_eq!(
        client.try_burn_for_vault(&holder, &0),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(
        client.try_burn_for_vault(&holder, &-5),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(client.balance(&holder), 10);
}

#[test]
fn burn_for_vault_cannot_underflow_holder_balance() {
    let env = Env::default();
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    client.mint(&holder, &10);

    assert_eq!(
        client.try_burn_for_vault(&holder, &11),
        Err(Ok(Error::InsufficientBalance.into()))
    );
    assert_eq!(client.balance(&holder), 10);
    assert_eq!(client.total_supply(), 10);
}

#[test]
fn transfers_are_unrestricted() {
    let env = Env::default();
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    let stranger = Address::generate(&env);

    client.mint(&holder, &5_000);
    // No allowlist, no gate: a fresh address receives receipts in one transfer.
    client.transfer(&holder, &stranger, &2_000);
    assert_eq!(client.balance(&holder), 3_000);
    assert_eq!(client.balance(&stranger), 2_000);
    assert_eq!(client.total_supply(), 5_000);
}

#[test]
fn transfer_rejects_insufficient_balance_and_negative_amount() {
    let env = Env::default();
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    let other = Address::generate(&env);
    client.mint(&holder, &100);

    assert_eq!(
        client.try_transfer(&holder, &other, &101),
        Err(Ok(Error::InsufficientBalance.into()))
    );
    assert_eq!(
        client.try_transfer(&holder, &other, &-1),
        Err(Ok(Error::InvalidAmount.into()))
    );
    assert_eq!(client.balance(&other), 0);
}

#[test]
fn approve_and_transfer_from_spend_allowance() {
    let env = Env::default();
    env.ledger().set_sequence_number(10);
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    let spender = Address::generate(&env);
    let to = Address::generate(&env);
    client.mint(&holder, &1_000);

    client.approve(&holder, &spender, &500, &(10 + 100));
    assert_eq!(client.allowance(&holder, &spender), 500);

    client.transfer_from(&spender, &holder, &to, &400);
    assert_eq!(client.allowance(&holder, &spender), 100);
    assert_eq!(client.balance(&to), 400);
    assert_eq!(client.balance(&holder), 600);

    assert_eq!(
        client.try_transfer_from(&spender, &holder, &to, &101),
        Err(Ok(Error::InsufficientAllowance.into()))
    );
}

#[test]
fn approve_requires_non_expired_ledger_when_amount_positive() {
    let env = Env::default();
    env.ledger().set_sequence_number(10);
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    let spender = Address::generate(&env);

    assert_eq!(
        client.try_approve(&holder, &spender, &1, &9),
        Err(Ok(Error::InvalidExpiry.into()))
    );
    // Expiry equal to the current sequence is still valid.
    client.approve(&holder, &spender, &1, &10);
    assert_eq!(client.allowance(&holder, &spender), 1);
}

#[test]
fn expired_allowance_reads_zero_and_cannot_be_spent() {
    let env = Env::default();
    env.ledger().set_sequence_number(10);
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    let spender = Address::generate(&env);
    let to = Address::generate(&env);
    client.mint(&holder, &100);
    client.approve(&holder, &spender, &50, &(10 + 5));

    env.ledger().set_sequence_number(16);
    assert_eq!(client.allowance(&holder, &spender), 0);
    assert_eq!(
        client.try_transfer_from(&spender, &holder, &to, &1),
        Err(Ok(Error::InsufficientAllowance.into()))
    );
}

#[test]
fn holder_can_burn_and_burn_from() {
    let env = Env::default();
    env.ledger().set_sequence_number(1);
    let (_vault, _id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);
    let spender = Address::generate(&env);
    let to = Address::generate(&env);
    client.mint(&holder, &1_000);
    client.transfer(&holder, &to, &200);

    // Holder self-burn.
    client.burn(&to, &50);
    assert_eq!(client.balance(&to), 150);
    assert_eq!(client.total_supply(), 950);

    // Delegated burn_from spends allowance.
    client.approve(&to, &spender, &100, &(1 + 10));
    client.burn_from(&spender, &to, &60);
    assert_eq!(client.balance(&to), 90);
    assert_eq!(client.allowance(&to, &spender), 40);
    assert_eq!(client.total_supply(), 890);
}

#[test]
fn burn_and_burn_from_require_authorization() {
    let env = Env::default();
    let (_vault, id) = deploy(&env);
    let client = EpochReceiptClient::new(&env, &id);
    let holder = Address::generate(&env);
    // No auth at all: mint fails, and holder burn/burn_from fail too.
    assert!(client.try_mint(&holder, &10).is_err());
    assert!(client.try_burn(&holder, &1).is_err());
    assert!(client.try_burn_from(&holder, &holder, &1).is_err());
}

#[test]
fn supply_equals_sum_of_balances_after_a_mixed_sequence() {
    let env = Env::default();
    env.ledger().set_sequence_number(1);
    let (_vault, _id, client) = deploy_mocked(&env);
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);

    client.mint(&a, &1_000);
    client.transfer(&a, &b, &250);
    client.mint(&c, &500);
    client.burn(&b, &50);
    client.burn_for_vault(&a, &100);
    client.approve(&c, &b, &200, &100);
    client.transfer_from(&b, &c, &a, &125);

    let sum = client.balance(&a) + client.balance(&b) + client.balance(&c);
    assert_eq!(client.total_supply(), sum);
    assert_eq!(sum, 1_000 - 50 - 100 + 500);
}

#[test]
fn mint_and_burn_emit_events() {
    let env = Env::default();
    let (_vault, id, client) = deploy_mocked(&env);
    let holder = Address::generate(&env);

    // `env.events().all()` exposes the events of the most recent invocation, so
    // check after each call. Each emits one SEP-41 event and one Unqueue receipt event.
    client.mint(&holder, &10);
    let minted = env.events().all().filter_by_contract(&id).events().len();
    assert_eq!(minted, 2);

    client.burn_for_vault(&holder, &4);
    let burned = env.events().all().filter_by_contract(&id).events().len();
    assert_eq!(burned, 2);
}
