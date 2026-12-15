//! Stable error codes for the redemption vault.
//!
//! Codes are part of the public interface: scripts and the demo decode them by value,
//! so never renumber an existing variant.

use soroban_sdk::contracterror;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Constructor or admin configuration is inconsistent.
    InvalidConfig = 1,
    /// A numeric argument is zero, negative or otherwise out of range.
    InvalidAmount = 2,
    /// `cut_off` is not strictly in the future.
    InvalidCutOff = 3,
    /// Epoch cap is not positive.
    InvalidCap = 4,
    /// No epoch exists with this id.
    EpochNotFound = 5,
    /// The epoch is not Open (or no epoch is open when one is required).
    EpochNotOpen = 6,
    /// The epoch cannot be closed (cutoff not reached) or another epoch is still open.
    EpochStillOpen = 7,
    /// `fund_epoch` requires an epoch in status Closed.
    EpochNotClosed = 8,
    /// `claim` / `sync_settled` require an epoch in status Funded.
    EpochNotFunded = 9,
    /// Requests are not accepted at or after the epoch cutoff.
    CutOffPassed = 10,
    /// Request would push the epoch total above its cap.
    CapExceeded = 11,
    /// New epochs and requests are paused.
    Paused = 12,
    /// The vault holds fewer RWA base units than `unfunded_units` (freeze/clawback).
    RwaShortfall = 13,
    /// The RWA SAC reports the vault is not authorized to use its balance.
    RwaNotAuthorized = 14,
    /// No NAV has been attested yet.
    NavMissing = 15,
    /// The NAV attestation is older than `max_nav_age` (or dated in the future).
    NavStale = 16,
    /// A new attestation must have a strictly newer `as_of`.
    NavNotAdvancing = 17,
    /// `as_of` is later than the ledger timestamp.
    NavInFuture = 18,
    /// NAV value must be positive.
    NavNotPositive = 19,
    /// NAV may not decrease.
    NavDecrease = 20,
    /// Upward NAV move exceeds `max_nav_step_bps`.
    NavStepTooLarge = 21,
    /// `fund_epoch` amount is below the NAV floor.
    PayoutBelowFloor = 22,
    /// The caller holds no receipts in this epoch.
    NothingToClaim = 23,
    /// A token transfer did not move exactly the requested amount.
    TransferMismatch = 24,
    /// Checked arithmetic overflowed.
    Overflow = 25,
    /// `sync_settled` was called while receipts are still outstanding.
    ReceiptsOutstanding = 26,
}
