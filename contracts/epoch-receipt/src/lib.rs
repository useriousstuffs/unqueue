#![no_std]
//! Unqueue epoch receipt: an unrestricted SEP-41 token minted 1:1 for RWA deposited
//! into one redemption epoch.
//!
//! - One deployment per epoch, created by the redemption vault with
//!   `__constructor(vault, epoch, decimals, name, symbol)`.
//! - Standard SEP-41 entrypoints are open to anyone: receipts can be transferred and
//!   traded without issuer KYC. That is what lets an open LP market price the wait.
//! - `mint` and `burn_for_vault` require the vault's authorization.

mod contract;
mod storage;

pub use contract::{EpochReceipt, EpochReceiptClient, Error, ReceiptBurnedForVault, ReceiptMinted};

#[cfg(test)]
mod test;
