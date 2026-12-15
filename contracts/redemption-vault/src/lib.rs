#![no_std]
//! Unqueue redemption vault: issuer-approved custody of a gated classic RWA,
//! per-epoch unrestricted receipts, NAV-guarded funding from actual redemption
//! proceeds, and pro-rata claims.
//!
//! See `docs/ARCHITECTURE.md` §4 for the state machine, storage layout, entrypoints,
//! rounding rules, invariants and threat model.

mod contract;
mod errors;
mod events;
mod receipt;
mod storage;
mod types;

pub use contract::{RedemptionVault, RedemptionVaultClient};
pub use errors::Error;
pub use receipt::{ReceiptClient, ReceiptInterface};
pub use types::{Config, Epoch, EpochStatus, FundingFloor, Nav};

#[cfg(test)]
mod test;
