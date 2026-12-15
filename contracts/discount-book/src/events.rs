//! Contract events of the discount book.
//!
//! Each event's first topic is its snake_case name (the `topics = [...]` prefix);
//! `#[topic]` fields follow as additional topics so indexers can filter by bid,
//! LP, holder or receipt. All other fields are in the data map under their own
//! names.

use soroban_sdk::{contractevent, Address};

#[contractevent(topics = ["receipt_registered"])]
pub struct ReceiptRegistered {
    #[topic]
    pub receipt: Address,
}

#[contractevent(topics = ["bid_posted"])]
pub struct BidPosted {
    #[topic]
    pub bid_id: u64,
    #[topic]
    pub lp: Address,
    #[topic]
    pub receipt: Address,
    pub price_bps: u32,
    pub usdc_cap: i128,
}

#[contractevent(topics = ["bid_cancelled"])]
pub struct BidCancelled {
    #[topic]
    pub bid_id: u64,
    #[topic]
    pub lp: Address,
    pub refund: i128,
}

#[contractevent(topics = ["filled"])]
pub struct Filled {
    #[topic]
    pub bid_id: u64,
    #[topic]
    pub holder: Address,
    #[topic]
    pub lp: Address,
    pub receipt: Address,
    pub receipt_amount: i128,
    pub usdc_out: i128,
    pub usdc_remaining: i128,
}
