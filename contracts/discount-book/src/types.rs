//! Public data types of the discount book.

use soroban_sdk::{contracttype, Address, Vec};

/// One LP bid on a registered receipt token.
///
/// Inactive bids are kept for history; their `usdc_remaining` is zero because a
/// full fill spends the escrow and a cancel refunds it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bid {
    pub id: u64,
    pub lp: Address,
    pub receipt: Address,
    /// Fraction of par in basis points (`1..=10_000`, `10_000` = 100%).
    pub price_bps: u32,
    /// Original USDC escrow.
    pub usdc_cap: i128,
    /// Unspent escrow still held by the book and owned by the LP.
    pub usdc_remaining: i128,
    pub created_at: u64,
    pub active: bool,
}

/// Per-receipt order book: active bid ids sorted by `(price_bps desc, id asc)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    /// Decimals of the receipt token (copied at registration).
    pub decimals: u32,
    /// Active bid ids in book order.
    pub bids: Vec<u64>,
}
