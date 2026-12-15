#![no_std]
//! Unqueue discount book: an open, USDC-escrowed bid book for Unqueue epoch
//! receipts. LPs escrow USDC behind a price; receipt holders sell at the best
//! bid without issuer approval.
//!
//! See `docs/ARCHITECTURE.md` §6 for the specification, pricing formula,
//! invariants and threat model.

mod contract;
mod errors;
mod events;
mod storage;
mod types;

pub use contract::{DiscountBook, DiscountBookClient};
pub use errors::Error;
pub use types::{Bid, Market};

#[cfg(test)]
mod test;
