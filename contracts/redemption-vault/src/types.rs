//! Public data types of the redemption vault.

use soroban_sdk::{contracttype, Address, BytesN};

/// Lifecycle of one redemption epoch.
///
/// `Open` accepts deposits, `Closed` awaits funding, `Funded` pays claims and
/// `Settled` has no receipts left. A zero-unit epoch moves from `Open` straight to
/// `Settled` when it closes.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EpochStatus {
    Open = 0,
    Closed = 1,
    Funded = 2,
    Settled = 3,
}

/// Immutable-ish vault configuration plus the mutable role addresses.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// Pauses requests/opening, rotates roles, changes limits and the redemption account.
    pub admin: Address,
    /// Opens epochs, attests NAV and funds closed epochs.
    pub issuer_agent: Address,
    /// Issuer account that receives the epoch's RWA when it is funded.
    pub redemption_account: Address,
    /// Stellar Asset Contract of the gated classic RWA.
    pub rwa: Address,
    /// Settlement asset (SAC or any SEP-41 token).
    pub usdc: Address,
    /// Wasm hash of `epoch_receipt.wasm`, deployed once per epoch.
    pub receipt_wasm: BytesN<32>,
    /// Must equal `rwa.decimals()` at construction (validated on-chain).
    pub rwa_decimals: u32,
    /// Must equal `usdc.decimals()` at construction (validated on-chain).
    pub usdc_decimals: u32,
    /// Seconds an attestation stays fresh.
    pub max_nav_age: u64,
    /// Maximum upward NAV change per attestation, in basis points of the previous NAV.
    pub max_nav_step_bps: u32,
    /// Maximum funding shortfall versus expected payout, in basis points.
    pub max_funding_gap_bps: u32,
}

/// Issuer agent's valuation: `value` USDC base units per whole RWA unit
/// (`10^rwa_decimals` RWA base units), as of `as_of` (Unix seconds).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Nav {
    pub value: i128,
    pub as_of: u64,
}

/// One redemption epoch.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Epoch {
    pub id: u64,
    /// SEP-41 receipt token for this epoch (deployed by the vault).
    pub receipt: Address,
    pub status: EpochStatus,
    pub cut_off: u64,
    /// Maximum total receipt units accepted in this epoch.
    pub cap: i128,
    /// RWA base units deposited (== receipts minted).
    pub total_units: i128,
    pub opened_at: u64,
    pub closed_at: Option<u64>,
    /// USDC base units actually funded.
    pub payout: i128,
    /// NAV value used at funding time.
    pub nav_used: i128,
    /// `as_of` of the NAV attestation used at funding time.
    pub nav_as_of: u64,
    pub funded_at: Option<u64>,
    /// Receipt units burned by claims.
    pub claimed_units: i128,
    /// USDC base units paid out by claims.
    pub claimed_usdc: i128,
    pub settled_at: Option<u64>,
}

/// Preview of what funding an epoch would require at the latest attested NAV.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FundingFloor {
    /// `floor(total_units * nav / 10^rwa_decimals)`.
    pub expected: i128,
    /// `ceil(expected * (10_000 - max_funding_gap_bps) / 10_000)`.
    pub min_payout: i128,
    pub nav_used: i128,
    pub nav_as_of: u64,
    /// False when the latest attestation is older than `max_nav_age`.
    pub nav_fresh: bool,
}
