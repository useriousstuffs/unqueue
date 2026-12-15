//! Contract events of the redemption vault.
//!
//! Each event's first topic is its snake_case name (the `topics = [...]` prefix);
//! `#[topic]` fields follow as additional topics so indexers can filter by epoch,
//! holder or owner. All other fields are in the data map under their own names.

use soroban_sdk::{contractevent, Address};

#[contractevent(topics = ["epoch_opened"])]
pub struct EpochOpened {
    #[topic]
    pub epoch_id: u64,
    pub receipt: Address,
    pub cut_off: u64,
    pub cap: i128,
}

#[contractevent(topics = ["epoch_closed"])]
pub struct EpochClosed {
    #[topic]
    pub epoch_id: u64,
    pub total_units: i128,
}

#[contractevent(topics = ["requested"])]
pub struct Requested {
    #[topic]
    pub epoch_id: u64,
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

#[contractevent(topics = ["nav_attested"])]
pub struct NavAttested {
    pub value: i128,
    pub as_of: u64,
}

#[contractevent(topics = ["epoch_funded"])]
pub struct EpochFunded {
    #[topic]
    pub epoch_id: u64,
    pub total_units: i128,
    pub payout: i128,
    pub nav_used: i128,
    pub nav_as_of: u64,
}

#[contractevent(topics = ["claimed"])]
pub struct Claimed {
    #[topic]
    pub epoch_id: u64,
    #[topic]
    pub holder: Address,
    pub units: i128,
    pub usdc: i128,
}

#[contractevent(topics = ["epoch_settled"])]
pub struct EpochSettled {
    #[topic]
    pub epoch_id: u64,
    pub total_units: i128,
    pub payout: i128,
    pub claimed_usdc: i128,
}

#[contractevent(topics = ["paused"])]
pub struct Paused {
    pub by: Address,
}

#[contractevent(topics = ["unpaused"])]
pub struct Unpaused {
    pub by: Address,
}

#[contractevent(topics = ["issuer_agent_changed"])]
pub struct IssuerAgentChanged {
    pub old: Address,
    pub new: Address,
}

#[contractevent(topics = ["redemption_account_changed"])]
pub struct RedemptionAccountChanged {
    pub old: Address,
    pub new: Address,
}

#[contractevent(topics = ["limits_changed"])]
pub struct LimitsChanged {
    pub max_nav_age: u64,
    pub max_nav_step_bps: u32,
    pub max_funding_gap_bps: u32,
}
