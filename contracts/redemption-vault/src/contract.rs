//! The Unqueue redemption vault.
//!
//! Epoch life cycle: `Open -> Closed -> Funded -> Settled` (a zero-unit epoch closes
//! straight to `Settled`). See `docs/ARCHITECTURE.md` §4 for the full specification,
//! storage layout, rounding rules and invariants.

use soroban_sdk::{
    contract, contractimpl, panic_with_error, token, Address, BytesN, ContractExecutable, Env,
    String,
};
use unqueue_common::math::{bps_floor, mul_div_ceil, mul_div_floor, pow10};

use crate::errors::Error;
use crate::events;
use crate::receipt::ReceiptClient;
use crate::storage;
use crate::types::{Config, Epoch, EpochStatus, FundingFloor, Nav};

/// Receipt decimals are capped like the receipt token itself.
const MAX_DECIMALS: u32 = 18;
/// Longest RWA symbol we accept when composing receipt names/symbols.
const MAX_SYMBOL_BYTES: usize = 48;

#[contract]
pub struct RedemptionVault;

#[contractimpl]
impl RedemptionVault {
    /// Configure the vault. No auth: deployment is the authorization.
    ///
    /// Validates limits, role separation (`admin != issuer_agent`), distinct assets
    /// and that the supplied decimals match `rwa.decimals()` / `usdc.decimals()`.
    pub fn __constructor(e: Env, config: Config) {
        storage::bump_instance(&e);
        validate_limits(
            &e,
            config.max_nav_age,
            config.max_nav_step_bps,
            config.max_funding_gap_bps,
        );
        let me = e.current_contract_address();
        if config.admin == config.issuer_agent
            || config.redemption_account == me
            || config.rwa == config.usdc
            || config.rwa_decimals > MAX_DECIMALS
            || config.usdc_decimals > MAX_DECIMALS
        {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        if token::TokenClient::new(&e, &config.rwa).decimals() != config.rwa_decimals
            || token::TokenClient::new(&e, &config.usdc).decimals() != config.usdc_decimals
        {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        storage::set_config(&e, &config);
        storage::set_paused(&e, false);
        storage::set_open_epoch(&e, None);
        storage::set_next_epoch_id(&e, 1);
        storage::set_unfunded_units(&e, 0);
    }

    // ------------------------------------------------------------------ views

    /// Current configuration (including rotated roles and limits).
    pub fn config(e: Env) -> Config {
        storage::bump_instance(&e);
        storage::config(&e)
    }

    /// True while new epochs and requests are paused.
    pub fn paused(e: Env) -> bool {
        storage::bump_instance(&e);
        storage::paused(&e)
    }

    /// Latest NAV attestation, if any.
    pub fn nav(e: Env) -> Option<Nav> {
        storage::bump_instance(&e);
        storage::nav(&e)
    }

    /// Id of the currently open epoch, if any.
    pub fn open_epoch_id(e: Env) -> Option<u64> {
        storage::bump_instance(&e);
        storage::open_epoch(&e)
    }

    /// Id the next `open_epoch` will use (ids start at 1).
    pub fn next_epoch_id(e: Env) -> u64 {
        storage::bump_instance(&e);
        storage::next_epoch_id(&e)
    }

    /// RWA base units deposited in epochs that are not funded yet.
    pub fn unfunded_units(e: Env) -> i128 {
        storage::bump_instance(&e);
        storage::unfunded_units(&e)
    }

    /// Epoch record; panics `EpochNotFound` if `id` does not exist.
    pub fn epoch(e: Env, id: u64) -> Epoch {
        storage::bump_instance(&e);
        storage::get_epoch(&e, id)
    }

    /// Receipt token address of an epoch; panics `EpochNotFound` if `id` does not exist.
    pub fn receipt(e: Env, id: u64) -> Address {
        storage::bump_instance(&e);
        storage::get_epoch(&e, id).receipt
    }

    /// RWA balance currently held by the vault.
    pub fn rwa_balance(e: Env) -> i128 {
        storage::bump_instance(&e);
        let c = storage::config(&e);
        token::TokenClient::new(&e, &c.rwa).balance(&e.current_contract_address())
    }

    /// USDC balance currently held by the vault.
    pub fn usdc_balance(e: Env) -> i128 {
        storage::bump_instance(&e);
        let c = storage::config(&e);
        token::TokenClient::new(&e, &c.usdc).balance(&e.current_contract_address())
    }

    /// Funding floor of an epoch at the latest attested NAV, or `None` if the epoch
    /// or NAV does not exist (or the computation overflows). `nav_fresh` reports
    /// whether `fund_epoch` would currently accept that attestation.
    pub fn funding_floor(e: Env, id: u64) -> Option<FundingFloor> {
        storage::bump_instance(&e);
        let c = storage::config(&e);
        let ep = storage::epoch(&e, id)?;
        let nav = storage::nav(&e)?;
        let (expected, min_payout) = compute_floor(&e, &c, ep.total_units, nav.value)?;
        let now = e.ledger().timestamp();
        Some(FundingFloor {
            expected,
            min_payout,
            nav_used: nav.value,
            nav_as_of: nav.as_of,
            nav_fresh: is_fresh(now, nav.as_of, c.max_nav_age),
        })
    }

    // ------------------------------------------------------------ issuer agent

    /// Open a new epoch and deploy its receipt token. Returns the new epoch id.
    ///
    /// Auth: `issuer_agent`. Checks: not paused; `cap > 0`; `cut_off > now`; no
    /// non-expired open epoch; no RWA shortfall. An expired open epoch is closed
    /// first (same rules as `close_epoch`). Effects: deploys `epoch-receipt` with
    /// deterministic salt `"UNQ1" || epoch_id_be`, stores the epoch, sets the open
    /// epoch slot. Emits `epoch_opened` (plus `epoch_closed` / `epoch_settled` for an
    /// auto-closed epoch).
    pub fn open_epoch(e: Env, cut_off: u64, cap: i128) -> u64 {
        storage::bump_instance(&e);
        let c = require_agent(&e);
        let now = e.ledger().timestamp();
        if storage::paused(&e) {
            panic_with_error!(&e, Error::Paused);
        }
        if cap <= 0 {
            panic_with_error!(&e, Error::InvalidCap);
        }
        if cut_off <= now {
            panic_with_error!(&e, Error::InvalidCutOff);
        }
        if let Some(open_id) = storage::open_epoch(&e) {
            let mut open = storage::get_epoch(&e, open_id);
            if now < open.cut_off {
                panic_with_error!(&e, Error::EpochStillOpen);
            }
            finalize_close(&e, &mut open, now);
        }
        require_no_shortfall(&e, &c);

        let id = storage::next_epoch_id(&e);
        let next_id = id
            .checked_add(1)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        storage::set_next_epoch_id(&e, next_id);

        let rwa_symbol = token::TokenClient::new(&e, &c.rwa).symbol();
        let (name, symbol) = build_receipt_strings(&e, &rwa_symbol, id);
        let receipt = e
            .deployer()
            .with_current_contract(receipt_salt(&e, id))
            .deploy_contract(
                ContractExecutable::Wasm(c.receipt_wasm.clone()),
                (
                    e.current_contract_address(),
                    id,
                    c.rwa_decimals,
                    name,
                    symbol,
                ),
            );

        let epoch = Epoch {
            id,
            receipt: receipt.clone(),
            status: EpochStatus::Open,
            cut_off,
            cap,
            total_units: 0,
            opened_at: now,
            closed_at: None,
            payout: 0,
            nav_used: 0,
            nav_as_of: 0,
            funded_at: None,
            claimed_units: 0,
            claimed_usdc: 0,
            settled_at: None,
        };
        storage::save_epoch(&e, &epoch);
        storage::set_open_epoch(&e, Some(id));
        events::EpochOpened {
            epoch_id: id,
            receipt,
            cut_off,
            cap,
        }
        .publish(&e);
        id
    }

    /// Attest the RWA's NAV. Auth: `issuer_agent`.
    ///
    /// `value` is USDC base units per whole RWA unit, as of `as_of` (Unix seconds).
    /// Checks: `value > 0`; `as_of <= now`; `now - as_of <= max_nav_age`; if a
    /// previous attestation exists: `as_of` strictly greater, `value` not lower, and
    /// the upward move at most `floor(previous.value * max_nav_step_bps / 10_000)`.
    /// Effects: stores the attestation. Emits `nav_attested`.
    pub fn attest_nav(e: Env, value: i128, as_of: u64) {
        storage::bump_instance(&e);
        let c = require_agent(&e);
        let now = e.ledger().timestamp();
        if value <= 0 {
            panic_with_error!(&e, Error::NavNotPositive);
        }
        if as_of > now {
            panic_with_error!(&e, Error::NavInFuture);
        }
        if now - as_of > c.max_nav_age {
            panic_with_error!(&e, Error::NavStale);
        }
        if let Some(prev) = storage::nav(&e) {
            if as_of <= prev.as_of {
                panic_with_error!(&e, Error::NavNotAdvancing);
            }
            if value < prev.value {
                panic_with_error!(&e, Error::NavDecrease);
            }
            let step = bps_floor(&e, prev.value, c.max_nav_step_bps)
                .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
            let ceiling = prev
                .value
                .checked_add(step)
                .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
            if value > ceiling {
                panic_with_error!(&e, Error::NavStepTooLarge);
            }
        }
        storage::set_nav(&e, &Nav { value, as_of });
        events::NavAttested { value, as_of }.publish(&e);
    }

    /// Fund a closed epoch with the USDC actually received from redeeming its RWA.
    ///
    /// Auth: `issuer_agent`. Checks: epoch exists and is `Closed`; `amount > 0`;
    /// NAV exists and is fresh; no RWA shortfall; the vault is authorized in the RWA
    /// SAC; `amount >= min_payout` where
    /// `expected = floor(total_units * nav.value / 10^rwa_decimals)` and
    /// `min_payout = ceil(expected * (10_000 - max_funding_gap_bps) / 10_000)`.
    /// Effects: moves `total_units` RWA from the vault to `redemption_account`, pulls
    /// `amount` USDC from `issuer_agent` into the vault (both balance-delta checked),
    /// records the actual payout and NAV used, marks the epoch `Funded`, releases its
    /// units from `unfunded_units`. Emits `epoch_funded`.
    pub fn fund_epoch(e: Env, id: u64, amount: i128) {
        storage::bump_instance(&e);
        let c = require_agent(&e);
        let now = e.ledger().timestamp();
        let mut ep = storage::get_epoch(&e, id);
        if ep.status != EpochStatus::Closed {
            panic_with_error!(&e, Error::EpochNotClosed);
        }
        if amount <= 0 {
            panic_with_error!(&e, Error::InvalidAmount);
        }
        let nav = storage::nav(&e).unwrap_or_else(|| panic_with_error!(&e, Error::NavMissing));
        if !is_fresh(now, nav.as_of, c.max_nav_age) {
            panic_with_error!(&e, Error::NavStale);
        }
        require_no_shortfall(&e, &c);
        let me = e.current_contract_address();
        require_rwa_authorized(&e, &c);

        let (_, min_payout) = compute_floor(&e, &c, ep.total_units, nav.value)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        if amount < min_payout {
            panic_with_error!(&e, Error::PayoutBelowFloor);
        }

        // Effects first: the transfers below revert atomically if anything fails.
        ep.payout = amount;
        ep.nav_used = nav.value;
        ep.nav_as_of = nav.as_of;
        ep.funded_at = Some(now);
        ep.status = EpochStatus::Funded;
        storage::save_epoch(&e, &ep);
        let unfunded = storage::unfunded_units(&e)
            .checked_sub(ep.total_units)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        storage::set_unfunded_units(&e, unfunded);

        // RWA leaves the vault for the issuer's redemption account.
        let rwa = token::TokenClient::new(&e, &c.rwa);
        let rwa_before = rwa.balance(&me);
        rwa.transfer(&me, &c.redemption_account, &ep.total_units);
        let rwa_after = rwa.balance(&me);
        if rwa_before.checked_sub(rwa_after) != Some(ep.total_units) {
            panic_with_error!(&e, Error::TransferMismatch);
        }

        // Actual redemption proceeds arrive from the issuer agent.
        let usdc = token::TokenClient::new(&e, &c.usdc);
        let usdc_before = usdc.balance(&me);
        usdc.transfer(&c.issuer_agent, &me, &amount);
        let usdc_after = usdc.balance(&me);
        if usdc_after.checked_sub(usdc_before) != Some(amount) {
            panic_with_error!(&e, Error::TransferMismatch);
        }

        events::EpochFunded {
            epoch_id: id,
            total_units: ep.total_units,
            payout: amount,
            nav_used: nav.value,
            nav_as_of: nav.as_of,
        }
        .publish(&e);
    }

    // ----------------------------------------------------------------- holders

    /// Deposit `amount` RWA into the open epoch and receive `amount` receipts 1:1.
    ///
    /// Auth: `owner`. Checks: not paused; an open epoch with `now < cut_off`;
    /// `amount > 0`; `total_units + amount <= cap`; no RWA shortfall; the vault is
    /// authorized in the RWA SAC. Effects: balance-delta-checked transfer of `amount`
    /// RWA from `owner` to the vault, mints `amount` receipts to `owner`, updates
    /// `total_units` and `unfunded_units`. Emits `requested`.
    pub fn request(e: Env, owner: Address, amount: i128) {
        owner.require_auth();
        storage::bump_instance(&e);
        let c = storage::config(&e);
        if storage::paused(&e) {
            panic_with_error!(&e, Error::Paused);
        }
        if amount <= 0 {
            panic_with_error!(&e, Error::InvalidAmount);
        }
        let now = e.ledger().timestamp();
        let open_id =
            storage::open_epoch(&e).unwrap_or_else(|| panic_with_error!(&e, Error::EpochNotOpen));
        let mut ep = storage::get_epoch(&e, open_id);
        if ep.status != EpochStatus::Open {
            panic_with_error!(&e, Error::EpochNotOpen);
        }
        if now >= ep.cut_off {
            panic_with_error!(&e, Error::CutOffPassed);
        }
        let new_total = ep
            .total_units
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        if new_total > ep.cap {
            panic_with_error!(&e, Error::CapExceeded);
        }
        require_no_shortfall(&e, &c);
        let me = e.current_contract_address();
        require_rwa_authorized(&e, &c);

        // Effects first: the calls below revert atomically if anything fails.
        ep.total_units = new_total;
        storage::save_epoch(&e, &ep);
        let unfunded = storage::unfunded_units(&e)
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        storage::set_unfunded_units(&e, unfunded);

        let rwa = token::TokenClient::new(&e, &c.rwa);
        let before = rwa.balance(&me);
        rwa.transfer(&owner, &me, &amount);
        let after = rwa.balance(&me);
        if after.checked_sub(before) != Some(amount) {
            panic_with_error!(&e, Error::TransferMismatch);
        }

        ReceiptClient::new(&e, &ep.receipt).mint(&owner, &amount);
        events::Requested {
            epoch_id: open_id,
            owner,
            amount,
        }
        .publish(&e);
    }

    /// Burn the caller's receipts of a funded epoch and pay their share of the payout.
    ///
    /// Auth: `holder`. Checks: epoch exists and is `Funded`; `units =
    /// receipt.balance(holder) > 0`. Payout: if `units == receipt.total_supply()`
    /// (last holder) the remainder `payout - claimed_usdc`, otherwise
    /// `floor(units * payout / total_units)`. Effects: burns all of the holder's
    /// receipts, updates `claimed_units` / `claimed_usdc`, settles the epoch when the
    /// receipt supply reaches zero, transfers USDC to the holder (skipped when zero).
    /// Emits `claimed` and, when settled, `epoch_settled`. Returns the USDC paid.
    pub fn claim(e: Env, holder: Address, id: u64) -> i128 {
        holder.require_auth();
        storage::bump_instance(&e);
        let c = storage::config(&e);
        let now = e.ledger().timestamp();
        let mut ep = storage::get_epoch(&e, id);
        if ep.status != EpochStatus::Funded {
            panic_with_error!(&e, Error::EpochNotFunded);
        }
        let receipt = ReceiptClient::new(&e, &ep.receipt);
        let units = receipt.balance(&holder);
        if units <= 0 {
            panic_with_error!(&e, Error::NothingToClaim);
        }
        let supply = receipt.total_supply();
        let remaining = ep
            .payout
            .checked_sub(ep.claimed_usdc)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        let out = if units == supply {
            remaining
        } else {
            if supply < units {
                panic_with_error!(&e, Error::Overflow);
            }
            mul_div_floor(&e, units, ep.payout, ep.total_units)
                .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow))
        };
        if out < 0 || out > remaining {
            panic_with_error!(&e, Error::Overflow);
        }

        // Effects first.
        ep.claimed_units = ep
            .claimed_units
            .checked_add(units)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        ep.claimed_usdc = ep
            .claimed_usdc
            .checked_add(out)
            .unwrap_or_else(|| panic_with_error!(&e, Error::Overflow));
        receipt.burn_for_vault(&holder, &units);
        let settled = receipt.total_supply() == 0;
        if settled {
            ep.status = EpochStatus::Settled;
            ep.settled_at = Some(now);
        }
        storage::save_epoch(&e, &ep);

        if out > 0 {
            token::TokenClient::new(&e, &c.usdc).transfer(
                &e.current_contract_address(),
                &holder,
                &out,
            );
        }
        events::Claimed {
            epoch_id: id,
            holder,
            units,
            usdc: out,
        }
        .publish(&e);
        if settled {
            events::EpochSettled {
                epoch_id: id,
                total_units: ep.total_units,
                payout: ep.payout,
                claimed_usdc: ep.claimed_usdc,
            }
            .publish(&e);
        }
        out
    }

    /// Mark a funded epoch `Settled` once all of its receipts are gone.
    ///
    /// Auth: none. This closes bookkeeping for the edge case where every holder
    /// self-burned their receipts (standard SEP-41 `burn`) instead of claiming.
    /// Checks: epoch is `Funded`; receipt `total_supply() == 0` (`ReceiptsOutstanding`
    /// otherwise). Emits `epoch_settled`.
    pub fn sync_settled(e: Env, id: u64) {
        storage::bump_instance(&e);
        let now = e.ledger().timestamp();
        let mut ep = storage::get_epoch(&e, id);
        if ep.status != EpochStatus::Funded {
            panic_with_error!(&e, Error::EpochNotFunded);
        }
        if ReceiptClient::new(&e, &ep.receipt).total_supply() != 0 {
            panic_with_error!(&e, Error::ReceiptsOutstanding);
        }
        ep.status = EpochStatus::Settled;
        ep.settled_at = Some(now);
        storage::save_epoch(&e, &ep);
        events::EpochSettled {
            epoch_id: id,
            total_units: ep.total_units,
            payout: ep.payout,
            claimed_usdc: ep.claimed_usdc,
        }
        .publish(&e);
    }

    // -------------------------------------------------------------- permissionless

    /// Close an open epoch once its cutoff has passed. Auth: none.
    ///
    /// Checks: epoch is `Open`; `now >= cut_off`. Effects: status becomes `Closed`
    /// with `total_units > 0`, or `Settled` immediately when no RWA was deposited;
    /// clears the open-epoch slot. Emits `epoch_closed` (and `epoch_settled` for an
    /// empty epoch).
    pub fn close_epoch(e: Env, id: u64) {
        storage::bump_instance(&e);
        let now = e.ledger().timestamp();
        let mut ep = storage::get_epoch(&e, id);
        if ep.status != EpochStatus::Open {
            panic_with_error!(&e, Error::EpochNotOpen);
        }
        if now < ep.cut_off {
            panic_with_error!(&e, Error::EpochStillOpen);
        }
        finalize_close(&e, &mut ep, now);
    }

    // -------------------------------------------------------------------- admin

    /// Pause new epochs and requests. Auth: `admin`. Never blocks close/fund/claim.
    pub fn pause(e: Env) {
        storage::bump_instance(&e);
        let c = require_admin(&e);
        storage::set_paused(&e, true);
        events::Paused { by: c.admin }.publish(&e);
    }

    /// Resume new epochs and requests. Auth: `admin`.
    pub fn unpause(e: Env) {
        storage::bump_instance(&e);
        let c = require_admin(&e);
        storage::set_paused(&e, false);
        events::Unpaused { by: c.admin }.publish(&e);
    }

    /// Replace the issuer agent. Auth: `admin`. The new agent must differ from the admin.
    pub fn set_issuer_agent(e: Env, new_agent: Address) {
        storage::bump_instance(&e);
        let mut c = require_admin(&e);
        if new_agent == c.admin {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        let old = c.issuer_agent;
        c.issuer_agent = new_agent.clone();
        storage::set_config(&e, &c);
        events::IssuerAgentChanged {
            old,
            new: new_agent,
        }
        .publish(&e);
    }

    /// Replace the issuer's redemption account that receives RWA on funding.
    /// Auth: `admin`. The new account must differ from the vault itself.
    pub fn set_redemption_account(e: Env, new_account: Address) {
        storage::bump_instance(&e);
        let mut c = require_admin(&e);
        if new_account == e.current_contract_address() {
            panic_with_error!(&e, Error::InvalidConfig);
        }
        let old = c.redemption_account;
        c.redemption_account = new_account.clone();
        storage::set_config(&e, &c);
        events::RedemptionAccountChanged {
            old,
            new: new_account,
        }
        .publish(&e);
    }

    /// Update NAV and funding guardrails. Auth: `admin`.
    ///
    /// Checks: `max_nav_age > 0`; `max_nav_step_bps <= 10_000`;
    /// `max_funding_gap_bps < 10_000`. Emits `limits_changed`.
    pub fn set_limits(e: Env, max_nav_age: u64, max_nav_step_bps: u32, max_funding_gap_bps: u32) {
        storage::bump_instance(&e);
        let mut c = require_admin(&e);
        validate_limits(&e, max_nav_age, max_nav_step_bps, max_funding_gap_bps);
        c.max_nav_age = max_nav_age;
        c.max_nav_step_bps = max_nav_step_bps;
        c.max_funding_gap_bps = max_funding_gap_bps;
        storage::set_config(&e, &c);
        events::LimitsChanged {
            max_nav_age,
            max_nav_step_bps,
            max_funding_gap_bps,
        }
        .publish(&e);
    }
}

// ---------------------------------------------------------------------- helpers

fn validate_limits(e: &Env, max_nav_age: u64, max_nav_step_bps: u32, max_funding_gap_bps: u32) {
    if max_nav_age == 0 || max_nav_step_bps > 10_000 || max_funding_gap_bps >= 10_000 {
        panic_with_error!(e, Error::InvalidConfig);
    }
}

fn require_agent(e: &Env) -> Config {
    let c = storage::config(e);
    c.issuer_agent.require_auth();
    c
}

fn require_admin(e: &Env) -> Config {
    let c = storage::config(e);
    c.admin.require_auth();
    c
}

/// The vault must hold at least every unfunded deposit (freeze/clawback guard).
fn require_no_shortfall(e: &Env, c: &Config) {
    let held = token::TokenClient::new(e, &c.rwa).balance(&e.current_contract_address());
    if held < storage::unfunded_units(e) {
        panic_with_error!(e, Error::RwaShortfall);
    }
}

/// The RWA SAC must report the vault authorized before any RWA moves.
fn require_rwa_authorized(e: &Env, c: &Config) {
    if !token::StellarAssetClient::new(e, &c.rwa).authorized(&e.current_contract_address()) {
        panic_with_error!(e, Error::RwaNotAuthorized);
    }
}

fn is_fresh(now: u64, as_of: u64, max_age: u64) -> bool {
    now >= as_of && now - as_of <= max_age
}

/// `(expected, min_payout)` for `total_units` at `nav_value`, or `None` on overflow.
fn compute_floor(e: &Env, c: &Config, total_units: i128, nav_value: i128) -> Option<(i128, i128)> {
    let scale = pow10(c.rwa_decimals)?;
    let expected = mul_div_floor(e, total_units, nav_value, scale)?;
    let keep_bps = 10_000u32.checked_sub(c.max_funding_gap_bps)?;
    let min_payout = mul_div_ceil(e, expected, keep_bps as i128, 10_000)?;
    Some((expected, min_payout))
}

/// Shared by `close_epoch` and the auto-close inside `open_epoch`.
fn finalize_close(e: &Env, ep: &mut Epoch, now: u64) {
    let empty = ep.total_units == 0;
    ep.closed_at = Some(now);
    if empty {
        ep.status = EpochStatus::Settled;
        ep.settled_at = Some(now);
    } else {
        ep.status = EpochStatus::Closed;
    }
    storage::save_epoch(e, ep);
    if storage::open_epoch(e) == Some(ep.id) {
        storage::set_open_epoch(e, None);
    }
    events::EpochClosed {
        epoch_id: ep.id,
        total_units: ep.total_units,
    }
    .publish(e);
    if empty {
        events::EpochSettled {
            epoch_id: ep.id,
            total_units: 0,
            payout: 0,
            claimed_usdc: 0,
        }
        .publish(e);
    }
}

/// Per-epoch deployment salt: `"UNQ1"` tag + big-endian epoch id, zero padded.
/// The deployer namespaces salts by the vault's own address, and epoch ids are
/// unique per vault, so receipt addresses are deterministic and collision-free.
fn receipt_salt(e: &Env, id: u64) -> BytesN<32> {
    let mut salt = [0u8; 32];
    salt[0] = b'U';
    salt[1] = b'N';
    salt[2] = b'Q';
    salt[3] = b'1';
    salt[4..12].copy_from_slice(&id.to_be_bytes());
    BytesN::from_array(e, &salt)
}

/// Names for the per-epoch receipt: `Unqueue <RWA symbol> Receipt #<id>` and
/// `u<RWA symbol>-<id>`.
fn build_receipt_strings(e: &Env, rwa_symbol: &String, id: u64) -> (String, String) {
    let sym = rwa_symbol.to_bytes();
    let sym_len = sym.len() as usize;
    if sym_len > MAX_SYMBOL_BYTES {
        panic_with_error!(e, Error::InvalidConfig);
    }
    let mut sym_buf = [0u8; MAX_SYMBOL_BYTES];
    sym.copy_into_slice(&mut sym_buf[..sym_len]);

    let mut digits = [0u8; 20];
    let dlen = write_u64_digits(id, &mut digits);

    let mut name_buf = [0u8; 128];
    let mut n = append_bytes(&mut name_buf, 0, b"Unqueue ");
    n = append_bytes(&mut name_buf, n, &sym_buf[..sym_len]);
    n = append_bytes(&mut name_buf, n, b" Receipt #");
    n = append_bytes(&mut name_buf, n, &digits[..dlen]);
    let name = String::from_bytes(e, &name_buf[..n]);

    let mut symbol_buf = [0u8; 80];
    let mut s = append_bytes(&mut symbol_buf, 0, b"u");
    s = append_bytes(&mut symbol_buf, s, &sym_buf[..sym_len]);
    s = append_bytes(&mut symbol_buf, s, b"-");
    s = append_bytes(&mut symbol_buf, s, &digits[..dlen]);
    let symbol = String::from_bytes(e, &symbol_buf[..s]);

    (name, symbol)
}

fn append_bytes(buf: &mut [u8], at: usize, src: &[u8]) -> usize {
    let end = at + src.len();
    buf[at..end].copy_from_slice(src);
    end
}

/// Writes the decimal digits of `v` into the front of `buf`, returning the length.
fn write_u64_digits(mut v: u64, buf: &mut [u8; 20]) -> usize {
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (v % 10) as u8;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    let len = buf.len() - i;
    buf.copy_within(i.., 0);
    len
}
