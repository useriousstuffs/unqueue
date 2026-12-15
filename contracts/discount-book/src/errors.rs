//! Stable error codes for the discount book.
//!
//! Codes are part of the public interface: scripts and the demo decode them by value,
//! so never renumber an existing variant.

use soroban_sdk::contracterror;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// Constructor configuration is inconsistent (bad decimals or self-reference).
    InvalidConfig = 1,
    /// Bid price must be in `1..=10_000` basis points.
    InvalidPrice = 2,
    /// Amount (escrow cap or receipt amount) is not positive.
    InvalidAmount = 3,
    /// The receipt token was not registered by the registrar.
    NotRegistered = 4,
    /// The receipt token is already registered.
    AlreadyRegistered = 5,
    /// No bid exists with this id.
    BidNotFound = 6,
    /// The bid exists but is no longer active (filled or cancelled).
    BidNotActive = 7,
    /// Only the bid's LP may cancel it.
    NotBidOwner = 8,
    /// The quoted USDC output rounds down to zero.
    ZeroOutput = 9,
    /// The quoted USDC output exceeds the bid's remaining escrow.
    ExceedsCap = 10,
    /// The quoted USDC output is below the holder's `min_usdc_out`.
    Slippage = 11,
    /// A token transfer did not move exactly the requested amount.
    TransferMismatch = 12,
    /// Checked arithmetic overflowed or the quote does not fit in `i128`.
    Overflow = 13,
}
