//! Storage-lifetime constants shared by the Unqueue contracts.
//!
//! Ledger close time is 5 seconds on Stellar, so one day is 17,280 ledgers.
//! Entries extend when their remaining lifetime drops below `TTL_THRESHOLD` up to
//! `TTL_EXTEND` (30 days). `extend_ttl(threshold, extend_to)` is a no-op while the
//! remaining lifetime is at or above `threshold`.

/// Ledgers in one day at 5 second close time.
pub const LEDGERS_PER_DAY: u32 = 17_280;

/// Extend an entry when fewer than one day of ledgers remain.
pub const TTL_THRESHOLD: u32 = LEDGERS_PER_DAY;

/// Extend an entry to thirty days of ledgers.
pub const TTL_EXTEND: u32 = 30 * LEDGERS_PER_DAY;
