# Architecture

Unqueue is an **issuer-approved redemption vault and open discount market** for gated
classic Stellar assets (RWA tokens issued with `AUTH_REQUIRED`, `AUTH_REVOCABLE` and
`AUTH_CLAWBACK_ENABLED`).

The holder problem: a gated RWA cannot leave the KYC'd circle without the issuer's
approval, so a holder who wants out must queue with the issuer for days or weeks.
Unqueue splits "who is allowed to hold the RWA" from "who funds the wait":

1. The issuer authorizes the vault contract as a holder of its classic asset
   (`set_authorized(vault, true)`).
2. During an epoch, any authorized holder deposits RWA into the vault and receives an
   unrestricted **SEP-41 epoch receipt** 1:1 (`epoch-receipt`, one token contract per
   epoch, deployed by the vault).
3. Receipts trade immediately on an open, permissionless **USDC discount bid book**
   (`discount-book`). LPs post firm bids (price in bps of par, USDC escrowed). Holders
   sell all or part of their receipts at the best bid they choose. No LP or buyer needs
   issuer KYC.
4. When the epoch's cutoff passes anyone closes it. The issuer's redemption agent
   (`issuer_agent`) attests the NAV and calls `fund_epoch` with the USDC it actually
   received from redeeming the epoch's RWA. The contract enforces a floor relative to
   the attested NAV, moves the RWA to the issuer's redemption account, and records the
   actual payout.
5. Receipt holders (original holders or LPs who bought at a discount) call `claim` and
   receive a pro-rata share of the actual payout. The last claimer receives the dust.

The vault never promises par. The issuer agent may pay more or less than NAV (subject
to the floor, default 5% below NAV, admin-configurable), and the market prices that
risk at a discount.

```
 holder ──approve/transfer──▶ discount-book ◀──escrow USDC── LP
   │                              │
   │ request(owner, amt)          │ fill(bid, holder, amt, min_out)
   ▼                              ▼
 redemption-vault ──deploys──▶ epoch-receipt (SEP-41, unrestricted)
   │  holds gated RWA                 ▲
   │  holds USDC                      │ claim(holder, epoch) burns receipts
   ▼                                  │
 issuer_agent: open_epoch / attest_nav / fund_epoch
   │  fund_epoch: RWA → redemption_account, USDC issuer_agent → vault
   ▼
 redemption_account (issuer redeems RWA off-chain, sends actual USDC)
```

## 1. Actors

| Actor | Key | Can do | Cannot do |
|---|---|---|---|
| Holder | own key | `request` RWA into an open epoch, `approve`/`transfer` receipts, `claim` payout | deposit RWA the vault is not authorized for, claim more than receipts held |
| LP | own key | `post_bid` (escrows USDC), `cancel_bid`, hold receipts, `claim` payout | touch escrow except cancel own bid, force a fill |
| Liquidator | any key | `fill` a bid for receipts they hold (typical path: LP buys at discount, then claims at par/actual payout) | fill without holding receipts |
| Issuer admin | admin key | `pause`/`unpause`, `set_issuer_agent`, `set_limits`, `set_redemption_account`, `register_receipt` on the book | move funds, mint receipts, open/fund epochs |
| Issuer agent | issuer_agent key | `open_epoch`, `attest_nav`, `fund_epoch` | lower NAV, pay below the NAV floor, skip the RWA transfer |
| Keeper / anyone | none | `close_epoch` once cutoff passed, read views | affect pricing or payouts |

The admin and issuer_agent must be different addresses (`InvalidConfig` otherwise).
Both are operated by the issuer in the demo; separating them proves the contract does
not need one all-powerful key for the epoch lifecycle.

## 2. Contracts

| Package | Wasm | Role | Upgradability |
|---|---|---|---|
| `contracts/common` (`unqueue-common`) | — (rlib only) | shared rounding/wide math, TTL constants, unit tests | n/a |
| `contracts/epoch-receipt` (`epoch-receipt`) | `epoch_receipt.wasm` | SEP-41 token, one per epoch, deployed by the vault | none |
| `contracts/redemption-vault` (`redemption-vault`) | `redemption_vault.wasm` | epoch state machine, RWA custody, NAV guard, funding, claims | none |
| `contracts/discount-book` (`discount-book`) | `discount_book.wasm` | registered receipts, firm USDC-escrowed bids, atomic fills | none |

No proxy, no admin upgrade path, no `set_admin` beyond the explicit role rotation
functions. A bug means redeploying; documented in `DECISIONS.md`.

### 2.1 Shared math (`unqueue-common`)

All amounts are `i128` base units. Rounding is explicit and always in the direction
stated below. Products are evaluated with a 256-bit intermediate where `a * b` could
otherwise overflow `i128`; results that do not fit `i128` return `None` → mapped to a
contract error instead of a panic.

| Function | Definition | Rounding |
|---|---|---|
| `pow10(n)` | `10^n` for `n <= 38`, checked | exact |
| `mul_div_floor(a, b, c)` | `floor(a * b / c)` | down |
| `mul_div_ceil(a, b, c)` | `ceil(a * b / c)` | up |
| `bps_floor(a, bps)` | `floor(a * bps / 10_000)` | down |
| `bps_ceil(a, bps)` | `ceil(a * bps / 10_000)` | up |

Invariants: `mul_div_floor(a, b, c) <= a * b / c <= mul_div_ceil(a, b, c)` and
`mul_div_ceil - mul_div_floor <= 1`.

## 3. `epoch-receipt`

A compact SEP-41 token (`soroban-token-sdk` 30 metadata/events, `TokenInterface`
implementation). It is intentionally **ungated**: anyone can hold and transfer it.

Constructor: `__constructor(vault: Address, epoch: u64, decimals: u32, name: String, symbol: String)`
- `decimals <= 18`; stores vault, epoch, metadata, `total_supply = 0`.

SEP-41 entrypoints: `allowance`, `approve`, `balance`, `transfer`, `transfer_from`,
`burn`, `burn_from`, `decimals`, `name`, `symbol`.

Vault-only extensions:
- `mint(to, amount)` — `vault.require_auth()`, `amount >= 0`; balance += amount,
  `total_supply += amount`; emits SEP-41 `mint`.
- `burn_for_vault(from, amount)` — `vault.require_auth()`, `amount > 0`; balance -=
  amount, `total_supply -= amount`; emits SEP-41 `burn`.

Views: `vault() -> Address`, `epoch() -> u64`, `total_supply() -> i128`.

Storage: instance for metadata/vault/epoch/supply; persistent for balances; temporary
for allowances (same shape as the official SDK 30 token example). TTL bumps on every
entrypoint that touches state (threshold ~1 day, extend to ~30 days of 5 s ledgers).

Notes:
- Standard `burn` lets a holder destroy their own receipts. That forfeits their claim
  (the payout stays in the vault for the remaining holders; see §5 claim math).
- `transfer_from` follows SEP-41 and spends allowance. The vault's `claim` and the
  book's `fill` never use `transfer_from`; they call `burn_for_vault` / `transfer` and
  rely on the caller's own authorization (see §7, "single-auth fills").

## 4. `redemption-vault`

### 4.1 Configuration (constructor, mostly immutable)

```rust
pub struct Config {
    pub admin: Address,              // pause, limits, roles
    pub issuer_agent: Address,       // open_epoch, attest_nav, fund_epoch
    pub redemption_account: Address, // issuer account that receives RWA on funding
    pub rwa: Address,                // SAC of the gated classic RWA
    pub usdc: Address,               // SAC/SEP-41 settlement asset
    pub receipt_wasm: BytesN<32>,    // uploaded epoch_receipt.wasm hash
    pub rwa_decimals: u32,           // read from rwa.decimals() in constructor
    pub usdc_decimals: u32,          // read from usdc.decimals() in constructor
    pub max_nav_age: u64,            // seconds an attestation stays fresh
    pub max_nav_step_bps: u32,       // max upward NAV move per attestation
    pub max_funding_gap_bps: u32,    // max shortfall vs NAV at funding
}
```

Constructor validation (`InvalidConfig`): `max_nav_age > 0`,
`max_nav_step_bps <= 10_000`, `max_funding_gap_bps < 10_000`,
`redemption_account != vault address`, `admin != issuer_agent`,
`rwa != usdc`, decimals ≤ 18.

Admin mutators: `pause()`, `unpause()`, `set_issuer_agent(new)` (new ≠ admin),
`set_limits(max_nav_age, max_nav_step_bps, max_funding_gap_bps)`,
`set_redemption_account(new)` (new ≠ vault).

### 4.2 Storage layout

Instance (bumped on every entrypoint):
`Config`, `Paused: bool`, `Nav: Option<Nav>`, `OpenEpoch: Option<u64>`,
`NextEpochId: u64` (starts at 1), `UnfundedUnits: i128`.

Persistent: `Epoch(u64) -> Epoch` (bumped on load/save; threshold 1 day, extend 30 days).

```rust
pub enum EpochStatus { Open, Closed, Funded, Settled }

pub struct Epoch {
    pub id: u64,
    pub receipt: Address,
    pub status: EpochStatus,
    pub cut_off: u64,
    pub cap: i128,          // max receipt units this epoch accepts
    pub total_units: i128,  // RWA base units deposited
    pub opened_at: u64,
    pub closed_at: Option<u64>,
    pub payout: i128,       // actual USDC funded
    pub nav_used: i128,
    pub nav_as_of: u64,
    pub funded_at: Option<u64>,
    pub claimed_units: i128,
    pub claimed_usdc: i128,
    pub settled_at: Option<u64>,
}

pub struct Nav { pub value: i128, pub as_of: u64 }
```

`Nav.value` is the USDC base-unit value the issuer agent attests for **one whole RWA
unit** (`10^rwa_decimals` RWA base units), as of `as_of` (Unix seconds). Example: RWA
and USDC both 7 decimals, NAV 1.00 → `value = 10_000_000`.

`UnfundedUnits` = RWA base units deposited in epochs that have not been funded yet.
`rwa.balance(vault) >= UnfundedUnits` is the **no-shortfall invariant**: it holds
unless the issuer freezes the vault, claws back RWA, or the RWA somehow leaves.

### 4.3 Epoch lifecycle

```
open_epoch ──▶ Open ──close_epoch (now >= cut_off and total_units > 0)──▶ Closed ──fund_epoch──▶ Funded ──last claim──▶ Settled
                 │
                 └──close_epoch (now >= cut_off and total_units == 0)──────────────────────────────────────────────▶ Settled
```

One Open epoch at a time. `open_epoch` auto-closes an expired Open epoch first (same
rules as `close_epoch`); it refuses while a non-expired Open epoch exists
(`EpochStillOpen`). An expired Open epoch still accepts no requests: `request` requires
`now < cut_off` (`CutOffPassed`).

### 4.4 Entrypoints

**`open_epoch(cut_off: u64, cap: i128) -> u64`** — `issuer_agent` auth.
Checks: not paused; `cap > 0`; `cut_off > now`; no non-expired open epoch; no RWA
shortfall. Effects: auto-close expired epoch if any; `id = next_epoch_id`; increment;
deploy receipt with salt `"UNQ1" || id_be_bytes` via
`deployer().with_current_contract(salt).deploy_contract(ContractExecutable::Wasm(receipt_wasm), (vault, id, rwa_decimals, name, symbol))`;
store `Epoch{Open, total_units 0, ...}`; set `OpenEpoch`; emit `epoch_opened`.
Name: `Unqueue <RWA symbol> Receipt #<id>`, symbol: `u<RWA symbol>-<id>`.

**`close_epoch(id: u64)`** — no auth (permissionless).
Checks: epoch exists; `Open`; `now >= cut_off` (`EpochStillOpen` otherwise). Effects:
`closed_at = now`; status `Closed`, or `Settled` immediately when `total_units == 0`
(also `settled_at = now`); clear `OpenEpoch`; emit `epoch_closed` (and `epoch_settled`
for the zero-unit case).

**`request(owner: Address, amount: i128)`** — `owner` auth.
Checks: not paused; an Open epoch exists; `now < cut_off`; `amount > 0`;
`total_units + amount <= cap`; no RWA shortfall
(`rwa.balance(vault) >= UnfundedUnits`); `rwa.authorized(vault) == true`
(`RwaNotAuthorized`). Effects: balance-delta-checked transfer of `amount` RWA from
`owner` to the vault (must increase the vault balance by exactly `amount`, else
`TransferMismatch`); mint `amount` receipts to `owner`; `total_units += amount`;
`UnfundedUnits += amount`; emit `requested`.

**`attest_nav(value: i128, as_of: u64)`** — `issuer_agent` auth.
Checks: `value > 0`; `as_of <= now`; `now - as_of <= max_nav_age`; if a previous
attestation exists: `as_of > previous.as_of` (`NavNotAdvancing`), `value >=
previous.value` (`NavDecrease`), `value - previous.value <= bps_floor(previous.value,
max_nav_step_bps)` (`NavStepTooLarge`). First attestation only needs positive and
fresh. Effects: store `Nav { value, as_of }`; emit `nav_attested`.

**`fund_epoch(id: u64, amount: i128)`** — `issuer_agent` auth.
Checks: epoch exists and is `Closed` (`EpochNotClosed`); NAV exists and is fresh
(`NavMissing` / `NavStale`, `now - nav.as_of <= max_nav_age`); no RWA shortfall;
`amount > 0`; `expected = mul_div_floor(total_units, nav.value, 10^rwa_decimals)`;
`min_payout = mul_div_ceil(expected, 10_000 - max_funding_gap_bps, 10_000)`;
`amount >= min_payout` (`PayoutBelowFloor`); `rwa.authorized(vault) == true`.
Effects: transfer `total_units` RWA from the vault to `redemption_account`
(balance-delta check); transfer `amount` USDC from `issuer_agent` to the vault
(balance-delta check); `payout = amount`, `nav_used = nav.value`,
`nav_as_of = nav.as_of`, `funded_at = now`, status `Funded`, `UnfundedUnits -=
total_units`; emit `epoch_funded`.

**`claim(holder: Address, id: u64) -> i128`** — `holder` auth.
Checks: epoch exists and is `Funded` (`EpochNotFunded`); `units =
receipt.balance(holder) > 0` (`NothingToClaim`); `supply = receipt.total_supply() >=
units`. Payout: if `units == supply` (last holder) → `out = payout - claimed_usdc`;
otherwise `out = mul_div_floor(units, payout, total_units)`. Guard
`out <= payout - claimed_usdc` (`Overflow`). Effects:
`claimed_units += units`; `claimed_usdc += out`; burn `units` via
`receipt.burn_for_vault(holder, units)`; if `receipt.total_supply() == 0` → status
`Settled`, `settled_at = now`; save; transfer `out` USDC vault → holder (skipped when
`out == 0`); emit `claimed` (and `epoch_settled` when settled). Returns `out`.

**Views**: `config()`, `paused()`, `nav() -> Option<Nav>`, `open_epoch_id() ->
Option<u64>`, `next_epoch_id() -> u64`, `unfunded_units() -> i128`, `epoch(id) ->
Epoch` (panics `EpochNotFound`), `receipt(id) -> Address`, `rwa_balance() -> i128`,
`usdc_balance() -> i128`, `funding_floor(id) -> Option<FundingFloor { expected,
min_payout, nav_used, nav_as_of }>` computed from the current fresh-or-not NAV (UI
convenience; `fund_epoch` re-checks freshness).

**Events** (`#[contractevent]`, topics in bold): `epoch_opened` (**epoch_id**, receipt,
cut_off, cap), `epoch_closed` (**epoch_id**, total_units), `requested` (**epoch_id**,
**owner**, amount), `nav_attested` (value, as_of), `epoch_funded` (**epoch_id**,
total_units, payout, nav_used, nav_as_of), `claimed` (**epoch_id**, **holder**, units,
usdc), `epoch_settled` (**epoch_id**, total_units, payout, claimed_usdc), `paused`
(by), `unpaused` (by), `issuer_agent_changed` (old, new),
`redemption_account_changed` (old, new), `limits_changed` (max_nav_age,
max_nav_step_bps, max_funding_gap_bps).

### 4.5 Pause semantics

`pause()` (admin) stops `open_epoch` and `request`. It never blocks `close_epoch`,
`attest_nav`, `fund_epoch`, `claim`, or views. A pause therefore cannot trap funds or
freeze an already-funded claim. `unpause()` restores normal operation.

### 4.6 Clawback / freeze protection

The issuer keeps full control of the classic asset: it can freeze the vault
(`set_authorized(vault, false)`) or claw back RWA from it at any time. Unqueue's rule:

- `UnfundedUnits` tracks deposits whose epoch has not been funded yet.
- Whenever `rwa.balance(vault) < UnfundedUnits` (a **shortfall**), `request` and
  `fund_epoch` fail with `RwaShortfall`, and `open_epoch` refuses to open a new epoch.
  `close_epoch`, `attest_nav` and `claim` keep working.
- Once the issuer restores the missing RWA (e.g. re-issues/claws back in, or unfreezes
  and tops up), the invariant holds again and operations resume.
- Claims on epochs that were already funded are paid from USDC already in the vault;
  they are never blocked by an RWA freeze or shortfall.
- If the vault is frozen at funding time, `fund_epoch` fails (`RwaNotAuthorized`)
  because the RWA transfer to `redemption_account` cannot succeed; the issuer must
  re-authorize the vault to settle. The epoch stays `Closed` and nothing is lost.
- If the issuer claws back RWA from the vault *after* funding, that is after settlement
  custody moved to `redemption_account`; funded epochs no longer hold RWA.

## 5. Rounding and payout math

Let `D = 10^rwa_decimals`, `U = 10^usdc_decimals`, `G = max_funding_gap_bps`,
`S = max_nav_step_bps`.

- Expected payout: `expected = floor(total_units * nav / D)` (down; one base unit of
  RWA dust at most is ignored in the floor).
- Funding floor: `min_payout = ceil(expected * (10_000 - G) / 10_000)` (up, so the
  issuer never pays less than `expected * (1 - G/10000)`; if `expected > 0` then
  `min_payout >= 1`). The issuer agent may fund any `amount >= min_payout`; the whole
  actual amount is distributed.
- Per-claim payout: `floor(units * payout / total_units)`, except the last receipt
  holder (`units == receipt.total_supply()`) who receives `payout - claimed_usdc`.
  Therefore `sum(payouts) == payout` once all receipts are claimed and each claim is
  at most `payout` times the holder's share, rounded down. Example: `payout = 100`,
  `total_units = 3` with three holders of 1 unit: two get 33 each, last gets 34.
- Self-burns shrink `receipt.total_supply()`; the eventual last holder receives the
  unclaimed remainder (`payout - claimed_usdc`), which includes forfeited burned
  units. If every receipt is self-burned, the USDC stays in the vault; anyone can call
  `sync_settled(id)` (see below) to close the epoch bookkeeping.
- `sync_settled(id)` — permissionless; if epoch is `Funded` and
  `receipt.total_supply() == 0`, mark `Settled` and emit `epoch_settled`. (Edge case
  after 100% self-burn.)

## 6. `discount-book`

Single contract, immutable `usdc` (constructor), `registrar` (constructor, the only
address allowed to register receipt tokens), and a sorted book per receipt.

Constructor: `__constructor(usdc: Address, registrar: Address)`; reads
`usdc.decimals()` and stores it.

Data:
```rust
pub struct Bid {
    pub id: u64,
    pub lp: Address,
    pub receipt: Address,
    pub price_bps: u32,      // 1..=10_000, fraction of par (10_000 = 100%)
    pub usdc_cap: i128,      // original escrow
    pub usdc_remaining: i128,// unspent escrow still owned by the LP
    pub created_at: u64,
    pub active: bool,
}
pub struct Market { pub decimals: u32, pub bids: Vec<u64> } // active bid ids, sorted
```
Storage: instance `Usdc`, `UsdcDecimals`, `Registrar`, `NextBidId` (starts at 1);
persistent `Market(receipt) -> Market` for registered receipts (presence =
registered) and `Bid(id) -> Bid`.

Book order: `price_bps` descending, then `id` ascending (earlier bid wins ties).
`post_bid` inserts into the sorted vector; full fill or cancel removes the id; partial
fill keeps its position. Bid structs are marked `active = false` and kept for history.

Pricing (par = 1 USDC per whole receipt unit; receipts carry the RWA's decimals):
`usdc_out(receipt_amount, price_bps) = floor(receipt_amount * price_bps * 10^usdc_dec /
(10_000 * 10^receipt_dec))`, computed with a 256-bit intermediate. When decimals match
this is `floor(receipt_amount * price_bps / 10_000)`. Rounding down favors the LP.

Entrypoints:
- `register_receipt(receipt: Address)` — `registrar` auth; not already registered;
  reads `receipt.decimals()` and stores `Market { decimals, bids: [] }`; emits
  `receipt_registered`. The registrar is expected to register only receipts deployed
  by the Unqueue vault (off-chain check; the book is receipt-agnostic).
- `post_bid(lp, receipt, price_bps, usdc_cap) -> u64` — `lp` auth; receipt registered;
  `1 <= price_bps <= 10_000`; `usdc_cap > 0`; balance-delta-checked USDC transfer
  `lp -> book` for `usdc_cap`; store `Bid{id, lp, receipt, price_bps, usdc_cap,
  usdc_remaining: usdc_cap, created_at: now, active: true}`; insert id into the sorted
  book; emit `bid_posted`. Returns `bid_id`.
- `cancel_bid(lp, bid_id) -> i128` — `lp` auth; bid exists, active, `bid.lp == lp`;
  marks inactive, removes from book, refunds `usdc_remaining` USDC `book -> lp` (if
  > 0); emits `bid_cancelled`; returns the refund.
- `fill(holder, bid_id, receipt_amount, min_usdc_out) -> i128` — `holder` auth; bid
  exists and active; `receipt_amount > 0`; `out = quote(...)`; `out > 0`
  (`ZeroOutput`); `out <= usdc_remaining` (`ExceedsCap`); `out >= min_usdc_out`
  (`Slippage`); effects: `usdc_remaining -= out`, deactivate & remove from book when
  zero; transfers: `receipt.transfer(holder, bid.lp, receipt_amount)` (vault-issued
  SEP-41; holder's auth entry for `fill` covers the nested transfer) and
  `usdc.transfer(book, holder, out)`; emit `filled`; return `out`.
- Views: `usdc()`, `registrar()`, `next_bid_id()`, `is_registered(receipt)`,
  `bid(bid_id) -> Option<Bid>`, `book(receipt) -> Vec<u64>`, `best_bid(receipt) ->
  Option<Bid>`, `bids(receipt, offset, limit) -> Vec<Bid>` (active bids in book order,
  paginated), `quote(bid_id, receipt_amount) -> Option<i128>`.

Events: `receipt_registered` (**receipt**), `bid_posted` (**bid_id**, **lp**,
**receipt**, price_bps, usdc_cap), `bid_cancelled` (**bid_id**, **lp**, refund),
`filled` (**bid_id**, **holder**, **lp**, receipt, receipt_amount, usdc_out,
usdc_remaining).

Notes:
- A bid's escrow can only leave via a holder filling it or the LP cancelling it. There
  is no admin withdrawal.
- LPs take issuer risk between fill and claim: the actual payout may be up to
  `max_funding_gap_bps` below NAV and NAV itself may be below par. The book does not
  read NAV; prices are the LP's own.
- Filling consumes no allowance: `fill` requires `holder` auth once and calls the
  receipt's `transfer` (see §7). The holder front-end only needs `fill` plus the
  standard receipt approval/transfer flows if they prefer OTC.

## 7. Authorization notes (single-auth fills and claims)

- `request`: holder authorizes `vault.request`; the vault calls `rwa.transfer(owner,
  vault, amount)`. The SAC's nested `owner.require_auth()` is represented as a
  `transfer` sub-invocation in the holder's authorization tree for `vault.request`
  (documented in the Authorization guide). The vault also calls `owner.require_auth()`
  explicitly so the auth tree is rooted at the vault call.
- `claim`: holder authorizes `vault.claim`; the vault calls its own receipt's
  `burn_for_vault` (vault is the direct invoker → authorized) and transfers USDC to
  the holder.
- `fill`: holder authorizes `book.fill`; the book calls `receipt.transfer(holder,
  lp, amount)` — the receipt's `from.require_auth()` is represented as a `transfer`
  sub-invocation in the holder's auth tree for `book.fill` (same rule). No `approve`
  transaction is needed. The book's own USDC transfer is authorized because the book
  is the direct invoker.
- `fund_epoch`: `issuer_agent.require_auth()` at the top; the USDC transfer
  `issuer_agent -> vault` is covered by the same auth tree.
- Mocked tests with `env.mock_all_auths()` do not prove nested auth works on a real
  network; the strict Rust auth-tree tests check the required `sub_invokes`, while the
  testnet e2e specifically checks `request`, `fill` and `fund_epoch` without mocks.
  Keep the testnet result in `docs/TESTNET-EVIDENCE.md`.

## 8. Invariants (each has a test)

Vault:
1. `sum(epoch.total_units for epochs not Funded/Settled) <= rwa.balance(vault)` after
   every successful call; equality holds when no shortfall exists
   (`rwa.balance(vault) == UnfundedUnits + dust?` — the vault never holds RWA other
   than unfunded deposits, so `rwa.balance(vault) == UnfundedUnits` after every
   successful call when there is no donation; donations only increase the balance).
2. At most one epoch is `Open`.
3. `unfunded_units == sum(epoch.total_units for open/closed epochs)`.
4. `claimed_usdc <= payout`, and after `Settled` with all supply burned,
   `claimed_usdc` equals the sum of all `claim` outputs.
5. When `receipt.total_supply() == 0` for a `Funded` epoch, status becomes `Settled`.
6. NAV: `value > 0`, `as_of` strictly increases, `value` never decreases, upward
   moves never exceed `max_nav_step_bps` of the previous value.
7. `fund_epoch` requires `amount >= min_payout` computed from the fresh NAV, and the
   recorded `payout` equals the USDC actually received.
8. `request` and `fund_epoch` fail whenever `rwa.balance(vault) < unfunded_units`;
   `claim` never depends on RWA balance or `authorized(vault)`.
9. Epoch cap is never exceeded; `request` never succeeds at or after `cut_off`.
10. Pause blocks only `request` and `open_epoch`.

Receipt:
11. `total_supply == sum(balances)`; vault-only mint/burn; mint increases supply and
    recipient balance by the same amount; burn cannot underflow.
12. Transfers are unrestricted and follow SEP-41 allowance rules for `transfer_from`.

Book:
13. Escrow conservation: `usdc.balance(book) == sum(bid.usdc_remaining for active
    bids)` after every call.
14. Book order: active ids sorted by `(price_bps desc, id asc)`; `best_bid` returns
    the first.
15. `fill` output equals quote, is `> 0`, `>= min_usdc_out`, `<= usdc_remaining`;
    receipts move holder → LP; USDC moves book → holder.
16. `cancel_bid` refunds exactly `usdc_remaining` and only the bid's LP can call it.
17. Unregistered receipts cannot receive bids.

## 9. Threat model (what breaks, what protects it)

| Threat | Protection |
|---|---|
| Issuer agent undercuts holders at funding | NAV floor: `amount >= ceil(expected * (1-G))`; actual `payout` recorded on-chain; NAV non-decreasing and step-limited; event history public |
| Issuer agent attests stale or future NAV | `as_of <= now`, `now - as_of <= max_nav_age` at attestation and again fresh at funding; `as_of` must strictly increase |
| Issuer agent inflates NAV to fake health | NAV is not a promise; the market only lends what it bids. Inflation only makes funding harder for the issuer (higher floor), never lets it pay holders less. Upward moves are step-limited |
| Issuer freezes the vault | New requests and funding fail (`RwaNotAuthorized`); already-funded claims still pay from vault USDC; `close_epoch` still works |
| Issuer claws back RWA from the vault | `rwa.balance(vault) < UnfundedUnits` shortfall blocks new requests, opening and funding until restored; claims of funded epochs unaffected |
| Malicious/buggy receipt token or fake receipt in the book | Only the registrar registers receipts; UI filters by receipts emitted from `epoch_opened` by the vault; LPs still choose their counterparty token consciously |
| Book tries to move holder receipts without consent | `fill` requires `holder.require_auth()`; receipts only move holder → bid.lp at the bid's own price with `min_usdc_out` slippage guard |
| LP funds moved by admin | No admin withdrawal; escrow leaves only via fills or the LP's own cancel |
| Reentrancy through token callbacks | Stellar SAC and SEP-41 tokens have no receiver hooks; state is updated before external USDC/RWA transfers in every entrypoint (checks-effects-interactions) |
| Rounding drains the vault | Last claimer takes the remainder; `claimed_usdc <= payout`; book rounds USDC out down; vault math uses 256-bit intermediates |
| Replay old signatures / authorization reuse | `require_auth` is always on the outermost call; arguments are bound (amount, ids, holder, min_out), and nested calls are covered by the top-level auth tree |
| Unbounded loop / gas griefing | Book sorted-vector operations are O(active bids for that receipt); paginated views; no loops over all epochs or holders |
| Stuck epoch (no funding) | Holders can sell receipts on the book after cutoff; claims open once funded; zero-unit epochs settle immediately |
| Holder self-burn / 100% self-burn | Self-burn forfeits claim; last claimer takes remainder; `sync_settled` closes the bookkeeping |
| Pause abuse | Pause cannot block close/fund/claim; admin cannot move funds |

Trust assumptions (disclosed): the issuer admin is trusted to configure the vault
honestly and not rotate roles maliciously; the issuer agent is trusted to attest
honest NAV and fund with the real redemption proceeds, bounded by the floor and the
NAV rules; the issuer (SAC admin) can always freeze/claw back the classic asset, which
Unqueue surfaces as a shortfall instead of hiding it; the registrar is trusted to
register only genuine receipts.

## 10. Limits / out of scope for the MVP

- No automatic cap-overflow rollover (a request over the cap is rejected; the holder
  retries in the next epoch).
- No NAV decrease path (operational recovery: rotate `issuer_agent`; a timelocked
  governance reset is future work).
- No partial-epoch funding or multiple funders; one `issuer_agent` funds the whole
  epoch.
- No fee, no protocol treasury, no upgrade proxy, no multisig module (use Stellar
  account multisig on the admin/agent accounts for mainnet).
- Receipts are transferable without KYC by design; this is the point of the product
  and is disclosed as such: Unqueue is for assets whose issuer has already approved
  the vault as a redemption counterparty, not a way to bypass issuer KYC of the
  original holder.
- TTL/archival: persistent entries must be bumped by use; archived entries can be
  restored via RPC helpers (standard Soroban).
- Mocked components in the demo: the RWA issuer (classic asset + SAC), the issuer
  agent, the redemption payout in mock USDC, and the LP/holder accounts are all
  testnet keys driven by the demo server. No real RWA or real USDC.

## 11. Frontend / one-click demo

Plain Node ESM server/function + static HTML/CSS/JS (no framework build step), using
`@stellar/stellar-sdk` 17.5.0. The shared demo engine (`web/demo-core.mjs`) drives the
contracts through `contract.Client.from` + `basicNodeSigner` and reads public deployment
metadata from `deployments/<name>.json` when local or committed `config/testnet.mjs` on
a fresh clone. Signing keys come only from `DEMO_*_SECRET` environment variables and
never enter the repository. `web/demo-api.mjs` owns JSON routing, per-client cooldown,
and error shaping; `web/server.mjs` serves the static UI locally and appends run
evidence, while `api/demo.mjs` is the Vercel Web Standard `fetch` adapter (same API
routes via `vercel.json` rewrites, evidence returned in the response only). The page
has no wallet requirement and runs scripted scenarios with tx links:

1. **Normal T+1**: open epoch → holder requests → LP bids at a discount → holder fills
   partly → cutoff passes → close → NAV attest → fund → both claim.
2. **Gate rollover / cap**: issuer freezes the vault → request fails → issuer
   re-authorizes → request succeeds; cap rejection shown.
3. **Freeze / clawback**: issuer claws back RWA from the vault → shortfall blocks new
   requests and funding with a clear on-chain error → issuer restores → resumed; a
   funded epoch keeps paying claims.
4. **Open book**: registers a receipt market, escrows a USDC bid, and reads the order
   book back, leaving one active escrowed bid visible.

Deployment addresses and tx hashes from each run are shown on the page and, on the local
server, recorded in `docs/TESTNET-EVIDENCE.md` for the submitted deployment. See
`DECISIONS.md` D-022 (UI) and D-023 (Vercel deployment).

## 12. Hosted guided sandbox

The sandbox is a second entry path on the same page, not a protocol change: every
action calls the same vault, book and receipt contracts with the same entrypoints.
It exists so a reviewer can run a complete epoch without installing a wallet, while
keeping each visitor's contracts isolated from the shared demo deployment.

```mermaid
flowchart LR
  subgraph Browser["Browser (no wallet)"]
    Keys["sandbox-keys.js<br/>WebCrypto Ed25519"]
    UI["sandbox.js<br/>step buttons + polling"]
    Store[("localStorage<br/>session token + throwaway secrets")]
  end

  subgraph Server["Stateless server"]
    API["demo-api.mjs<br/>sandbox routes"]
    Core["sandbox-core.mjs<br/>step gate + HMAC token"]
    Chain["sandbox-chain.mjs<br/>SDK adapter"]
  end

  subgraph Testnet["Stellar testnet"]
    Vault["Session vault<br/>fresh per visitor"]
    Book["Session book<br/>fresh per visitor"]
    Assets["Shared mock UNQRWA / UNQUSD"]
  end

  Keys --> UI
  UI <--> Store
  UI -->|"POST session / step<br/>x-unqueue-sandbox-token"| API
  API --> Core
  Core --> Chain
  Chain -->|"deploy, trustlines, mints, invoke"| Vault
  Chain --> Book
  Chain --> Assets
  Chain -->|"read snapshot on every request"| Vault
```

### 12.1 Modules

| Module | Runtime | Responsibility |
|---|---|---|
| `web/sandbox-core.mjs` | server | `SANDBOX_STEPS` and `SANDBOX_AMOUNTS`; readiness and secret status; HMAC session-token codec; `deriveStepStates` / `deriveProgress`; `runStep` gating; contract-error decoding; `SandboxError` status codes |
| `web/sandbox-chain.mjs` | server | Stellar testnet adapter: per-session vault/book deployment from Wasm hashes, Friendbot funding, trustlines and issuer authorization, mock mints, role- and holder-signed transactions, and `readState` |
| `web/public/sandbox.js` | browser | The guided UI: start/refresh controls, ten step buttons, balances, epoch panel, transaction feed, localStorage record, 5 s polling and live countdowns |
| `web/public/sandbox-keys.js` | browser | WebCrypto Ed25519 key generation and StrKey encoding (version byte, base32, CRC16-XModem) |

`web/demo-api.mjs` owns the HTTP routes and error shaping; `web/server.mjs` adds the
sandbox to the local adapter and serves the static files; `api/demo.mjs` exposes the
same routes through Vercel rewrites. The three Wasm hashes in `config/testnet.mjs`
are the only build artifacts the sandbox needs at runtime.

### 12.2 Session lifecycle

1. **Provision.** The browser generates throwaway holder and LP keypairs and sends
   their secrets to `POST /api/sandbox/session`. The server checks that all four
   role secrets are present, that both keys parse and differ, funds both accounts
   through Friendbot, creates the UNQRWA/UNQUSD trustlines, authorizes them with the
   mock issuers, deploys a vault and a book from the committed Wasm hashes, and mints
   10 UNQRWA to the holder plus 10 UNQUSD each to the LP and the shared agent.
2. **Identify.** The server returns an HMAC-signed token containing only `v`, `vault`,
   `book`, `holder`, `lp`, `iat` and `exp`, together with the first on-chain snapshot
   and setup transaction links. The holder/LP secrets stay in the browser.
3. **Read.** Every `GET /api/sandbox/state` with the token re-queries the session's
   vault, book, receipt and mock-asset balances. There is no server-side session
   store, so a cold serverless instance answers from chain state.
4. **Gate.** `runStep` re-derives the step states before signing. It rejects a done
   step, a step whose predecessors are incomplete, a step before its cutoff, and an
   expired deposit window with 409; it rejects a holder/LP secret that does not match
   the token with 403; it decodes on-chain failures to 422 with the stable contract
   error name and code. Holder/LP steps sign with the browser key; admin, agent and
   issuer steps use the environment keys.
5. **Settle.** The tenth step burns the last receipt, the vault marks the epoch
   `Settled`, and the UI's derived progress reports 10/10 complete.

### 12.3 API routes

All sandbox responses are JSON with `cache-control: no-store` and
`access-control-allow-origin: *`; the session token travels in
`x-unqueue-sandbox-token`, never in a query string.

| Method and path | Auth | Response |
|---|---|---|
| `GET /api/sandbox/state` | none | Readiness meta: `ready`, per-role `secrets`, `steps`, `amounts`, `cutoffSeconds`, `ttlSeconds`, `explorer` |
| `GET /api/sandbox/state` | token | `session`, on-chain `snapshot`, derived `progress`, plus the meta fields |
| `POST /api/sandbox/session` | JSON `{ holderSecret, lpSecret }` | `token`, `session`, `snapshot`, `progress`, setup `txs`; 400 for a missing or invalid key, 500 for missing server roles, 429 for the per-client cooldown |
| `POST /api/sandbox/step/:name` | token, plus `holderSecret` or `lpSecret` for holder/LP steps | Updated `snapshot`, `progress`, `step` and `txs`; 401 missing/invalid token, 403 wrong step key, 404 unknown step, 409 locked/done/waiting/expired, 410 expired session, 422 contract rejection |

`locked`, `done`, `waiting` and `expired` are returned with `details.status`; a
waiting `close-epoch` also carries `details.retryAfterMs` and a `retry-after` header.
The browser uses those fields to keep the countdown, refresh when the cutoff passes,
and offer a fresh sandbox after expiry.

### 12.4 Security and deployment boundaries

- The server has the holder/LP secrets only inside a step request and only for the
  duration of signing; it never logs, stores, or returns them. The token contains
  public keys and contract IDs, so a leaked token cannot move value outside the
  contract's own rules.
- The HMAC key is derived from existing `DEMO_ADMIN_SECRET` and `DEMO_AGENT_SECRET`
  values; the sandbox adds no new secret name. Token lifetime defaults to 1800 s, and
  the deposit cutoff defaults to 45 s.
- Readiness is public but reports only `valid`, `missing` or `invalid` per role. A
  missing role fails the session or step before any chain call, with the environment
  variable name in the error.
- The route is unauthenticated and spends throwaway testnet keys, bounded by
  `DEMO_SANDBOX_COOLDOWN_MS` per client. The cooldown and rate map live per warm
  instance on Vercel; there is no distributed lock. Hosted use requires the six
  `DEMO_*_SECRET` variables and a redeploy, and the function does not append evidence
  to the repository.
- Provisioning is real testnet traffic (Friendbot, Horizon, RPC). It is demo-only and
  has no real-world value; the shared mock issuers are throwaway keys.

See `DECISIONS.md` D-024 and `VERIFIED-FACTS.md` §14.
