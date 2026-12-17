# Decisions (ADR log)

Newest first? No — appended in decision order. Status values: **Accepted**,
**Superseded**, **Open (verify by …)**.

## D-001 — Product: Unqueue, issuer-approved redemption vault + open discount book
**Accepted 2026-12-15.** Chosen from the pre-build competitive scan over rejected
ideas (agent spend-guard/x402, ML-DSA wallet, W-address deposits, escrow/milestone,
MPP streaming, price guard, yield router, confidential-token wallet, CCTP checkout,
prediction market, options, CDP stablecoin, Leontief-style RWA lending, in-field RWA
clearinghouse). Rationale: concrete, demoable on testnet, uses Stellar's unique
classic-asset controls (SAC `authorized`/clawback/freeze) in the product's core
rather than as a side note, and has a clear 10-day build path.

## D-002 — Toolchain pins
**Accepted 2026-12-15.** Rust 1.98.1, target `wasm32v1-none`, `stellar-cli 30.0.1`,
`soroban-sdk 30.0.0`, `soroban-token-sdk 30.0.0`, `@stellar/stellar-sdk 17.5.0`,
Node `>=22.12.0` (local 24.20.0). SDK 30 requires building with `stellar contract
build` from CLI ≥ 30.0.0; all of this is recorded in `VERIFIED-FACTS.md`.
Consequence: CI pins CLI 30.0.1 and the Node 22 LTS line.

## D-003 — Three contract crates + one shared rlib
**Accepted 2026-12-15.** `epoch-receipt`, `redemption-vault`, `discount-book` are
separate cdylib contracts; `unqueue-common` holds only rounding math and TTL constants
and unit tests. Rationale: keeps the receipt small and independently auditable, lets
the vault deploy receipts from a Wasm hash, and avoids duplicated rounding code.

## D-004 — Epochs: one open at a time, receipts per epoch, no rollover
**Accepted 2026-12-15.** Each epoch deploys a fresh `epoch-receipt` with deterministic
salt `"UNQ1" || id_be`. One Open epoch at a time. An expired Open epoch is
auto-closed when the next epoch opens. Requests over the cap are rejected rather than
rolled into a new epoch: implicit cross-epoch receipt deployment complicates UX,
accounting and testing for little MVP value. Zero-unit epochs settle immediately
when closed.

## D-005 — Epoch status model `Open → Closed → Funded → Settled`
**Accepted 2026-12-15.** `Closed` means cutoff passed and units are known; `Funded`
means RWA moved out and USDC is in the vault; `Settled` means receipt supply is zero
(claimed or self-burned). `close_epoch` is permissionless. `sync_settled` handles the
100% self-burn edge case.

## D-006 — Issuer controls: `admin` vs `issuer_agent`, mostly immutable config
**Accepted 2026-12-15.** `admin`: pause, limits, rotate roles, set redemption
account, register receipts on the book (via `registrar`). `issuer_agent`: open epoch,
attest NAV, fund epoch. Protocol contracts (`rwa`, `usdc`, `receipt_wasm`) are
immutable after construction; no upgrade proxy. `admin != issuer_agent` enforced.
Rationale: least privilege and a small audit surface. Recovery from a bug is a new
deployment, which is acceptable for a hackathon MVP and disclosed.

## D-007 — NAV rules: non-decreasing, step-limited, fresh
**Accepted 2026-12-15.** Attestation stores `(value, as_of)` where `value` is USDC
base units per whole RWA unit. Rules: positive, `as_of <= now`, age ≤ `max_nav_age`,
`as_of` strictly increasing, `value >= previous.value`, upward move ≤
`max_nav_step_bps` per attestation. Funding re-checks freshness. Rationale: protects
holders from a last-minute NAV cut before funding. Known limitation: an erroneous
high attestation cannot be lowered (only role rotation); documented in
`ARCHITECTURE.md` §10 and listed as mainnet hardening.

## D-008 — Funding floor and actual-proceeds distribution
**Accepted 2026-12-15.** `expected = floor(units * nav / 10^rwa_decimals)`,
`min_payout = ceil(expected * (10_000 - max_funding_gap_bps) / 10_000)`, default
`max_funding_gap_bps = 500` (5%). `fund_epoch` requires `amount >= min_payout`,
transfers `units` RWA vault → `redemption_account` and `amount` USDC issuer_agent →
vault (both balance-delta checked), records the actual `payout`, and distributes the
whole actual payout pro-rata. The issuer agent may pay above NAV; surplus goes to
holders.

## D-009 — Claim math and dust
**Accepted 2026-12-15.** Non-last claim: `floor(units * payout / total_units)`. Last
claimer (`receipt.balance(holder) == receipt.total_supply()`): `payout -
claimed_usdc`. Rationale: sum of claims equals payout exactly; dust (and anything
forfeited by self-burns) goes to the last claimer; no stuck dust in normal flows.
Receipts are burned before USDC transfer. `total_supply() == 0` → `Settled`.

## D-010 — Receipts are deliberately unrestricted SEP-41
**Accepted 2026-12-15.** No allowlist, no transfer hook, standard `TokenInterface`
with `soroban-token-sdk` 30 metadata/events. Only `mint` and `burn_for_vault` are
vault-gated. This is what makes an open LP market possible; disclosed as the product
design. Holders may also `burn` their own receipts (standard SEP-41); accounting
handles it as described in D-009 and `ARCHITECTURE.md` §5.

## D-011 — Clawback/freeze protection: `UnfundedUnits` shortfall invariant
**Accepted 2026-12-15.** Track `UnfundedUnits` (deposits in not-yet-funded epochs).
`rwa.balance(vault) >= UnfundedUnits` is checked in `request`, `open_epoch` (no new
epoch while short) and `fund_epoch`. `rwa.authorized(vault)` is checked before any
RWA transfer out/in (`request`, `fund_epoch`). `close_epoch`, `attest_nav` and
`claim` never depend on the RWA, so funded claims survive issuer freeze/clawback.
Rationale: fail closed on new risk, never trap settled value.

## D-012 — Pause scope
**Accepted 2026-12-15.** `pause` blocks only `open_epoch` and `request`. Never
`close_epoch`, `attest_nav`, `fund_epoch`, `claim`, or views. Prevents an admin pause
from trapping funds.

## D-013 — Discount book: single contract, registrar, USDC escrow, sorted vector
**Accepted 2026-12-15.** Immutable `usdc`; `registrar` is the only address that can
register receipts (registrar checks off-chain that the receipt came from the vault's
`epoch_opened` event). LPs escrow USDC on `post_bid`; no admin withdrawal. Price is
`price_bps` in 1..=10_000 of par; USDC out rounds down with 256-bit intermediates and
decimal scaling. Book per receipt is a `Vec<u64>` kept sorted by
`(price_bps desc, id asc)`; O(active bids) insertion/removal with no loops over all
bids in fills. Rationale: simple, deterministic, cheap to audit, enough for the demo
scale; a heap/order-statistic tree is listed as mainnet hardening if books grow.

## D-014 — Fills use single-auth nested transfer, not allowance
**Accepted 2026-12-15.** `fill(holder, bid_id, receipt_amount, min_usdc_out)` requires
`holder.require_auth()` once, then calls `receipt.transfer(holder, bid.lp, amount)`.
The holder's authorization tree for `book.fill` covers the nested transfer
(`from.require_auth()` inside the receipt), so no prior `approve` transaction is
needed. Same pattern as `vault.request` calling `rwa.transfer(owner, vault, ...)`.
**Verified on testnet 2026-12-15.** Tests use `mock_all_auths`, and the e2e also
proved the path with real signing: `request`, `post_bid`, `fill` and
`fund_epoch` succeeded without a prior receipt or USDC allowance transaction.
Evidence is recorded in `docs/TESTNET-EVIDENCE.md` (`851e5145...`,
`a9a2ddae...`, `a22d015d...`, `bc8fb40e...`). Fallback if a future network or
client rejects nested authorization:
`fill` switches to `transfer_from` and the UI adds an `approve(book, amount,
live_until_ledger)` step (still atomic fill, two holder transactions).

## D-015 — Mock settlement asset instead of testnet Circle USDC
**Accepted 2026-12-15.** The demo issues its own disclosed mock classic USDC (SAC)
rather than using Circle's testnet USDC, which is fragmented across issuers/venues and
would make runs non-hermetic. Both mock RWA and mock USDC are 7-decimal classic assets
created with flags `--set-required --set-revocable --set-clawback-enabled`.

## D-016 — Scripts and demo: Node ESM, CLI for setup, SDK for app
**Accepted 2026-12-15.** `scripts/*.mjs` run on Node >= 22.12 without bash, Python,
jq or pnpm. Setup uses the `stellar` CLI (`--set-options`, `contract asset deploy`,
`contract deploy`, `contract invoke`); the web demo uses `@stellar/stellar-sdk` 17.5
`contract.Client.from` + `basicNodeSigner` with server-held testnet keys. No wallet
needed by judges. Rationale: matches the most recent Full Orbit reference project
(Guarded Feed) and keeps the demo one-click.

## D-017 — Storage/TTL constants
**Accepted 2026-12-15.** Persistent entries and contract instances extend TTL when
below 1 day of ledgers (`17_280` at 5 s/ledger) up to 30 days (`518_400`), the same
order of magnitude as Guarded Feed and the official token example. Rationale: active
epochs/receipts stay alive through the demo; archival remains restorable by standard
RPC tooling. Constants live in `unqueue-common`.

## D-018 — Events
**Accepted 2026-12-15.** `#[contractevent]` structs with key identifiers as `#[topic]`
(epoch id, holder, owner, bid id, lp, receipt). Receipt token emits standard
`soroban-token-sdk` SEP-41 events. No `sparse` subtleties: all event fields are
non-void and explicitly declared.

## D-019 — Git and reference hygiene
**Accepted 2026-12-15.** `references/repos/` and `references/docs/` are gitignored;
only `references/README.md` and `docs/SOURCES.md` are tracked so judges see what was
consulted without vendoring third-party code. Upstream code is never copied; standard
SEP-41 interface structure follows the official SDK example and SEP-41 spec with
attribution in file headers.

## D-020 — Error handling
**Accepted 2026-12-15.** Contract errors are `#[contracterror]` enums with explicit
`u32` codes (stable for scripts/UI error decoding). Arithmetic uses checked ops and
`Option`-returning wide math mapped to errors; no silent wrapping. Every entrypoint
doc comment lists auth, checks, effects and emitted events.

## D-021 — Unverified items gate
**Completed 2026-12-15.** The testnet setup, e2e and spike confirmed the classic-
asset flag → SAC → authorize contract → freeze → clawback sequence,
`set_authorized` before first balance, balance-delta transfer checks,
`deploy_contract` receipt deployment and friendbot funding. The reproducible
spike remains in the codebase as a regression/evidence tool.

## D-022 — Judge-facing UI: "Exit Clearing House" security-print broadsheet
**Accepted 2026-12-16.** Supersedes the initial warm analytical console direction. The
no-wallet dashboard is designed as a security-print broadsheet fused with a live clearing
terminal: bone/security paper, ink rules, deep-forest terminal panels, an acid-lime
signal accent, amber warnings, muted-red failures, hard offset shadows, stamped statuses,
perforated receipt edges, ledger rows, and guilloche rosettes. Typography is self-hosted
Big Shoulders Display (display), Archivo (body), and DM Mono (data), all SIL OFL 1.1 with
license texts in `web/public/fonts/`; icons are inline SVG symbols and the favicon is a
local SVG, so there is no CDN/runtime dependency.

The page is composed as a narrative rather than a generic KPI grid: masthead with sticky
scroll-spy navigation; a hero statement ("THE WAIT IS AN ASSET.") paired with a live
EXIT RECEIPT ticket populated from the latest epoch; a wire marquee and four-column
telemetry strip; a dark route map showing the direct bid exit (03A) and the hold-to-settle
path (03B); the clearing ledger; a dark NAV terminal alongside a custody statement; the
warm paper discount book with receipt-market registry; a dark proof lab combining stress
tests and the public evidence feed; and plain-language disclosures with a bold footer.

Evidence rules are unchanged: NAV history is plotted as discrete agent attestations
placed by epoch, adjacent points are connected only when no epoch is missing, missing
epochs are explicitly labelled, and a current-value summary plus collapsible attestation
table accompany the plot. X-axis labels are greedily thinned and first/last labels kept
so they never overlap on narrow screens. Motion (wire marquee, blinking live dots) is
disabled under `prefers-reduced-motion`, smooth scrolling falls back to instant, focus
rings adapt to paper and dark bands, and layout was verified from 360 to 1440 px with no
horizontal overflow. `web/server.mjs` serves `.woff2` as `font/woff2` with `nosniff`,
one-day caching for fonts, and no-cache for HTML/CSS/JS.

Rationale: at first glance a generic SaaS dashboard makes Unqueue look interchangeable
with any hackathon CRUD app, while the product's real idea — a gated asset's waiting
period becomes a tradable claim — is inherently a piece of financial paper. Making the
live receipt the hero artifact and wrapping the evidence in a clearing-house print
language gives reviewers an immediate, memorable identity without sacrificing the
evidence-first hierarchy or accessibility.

## D-023 — Vercel deployment: static `web/public` + one Node function, shared engine

**Accepted 2026-12-16.** The demo is deployable by importing the GitHub repository into
Vercel with no build step and no local ignored files. `vercel.json` selects the "Other"
framework (`null`), an empty `buildCommand`, output directory `web/public`, Fluid
compute, and a `maxDuration` of 200 seconds for `api/demo.mjs` (above the default 180 s
scenario timeout, within Hobby's 300 s limit). Rewrites map `/api/state`,
`/api/scenario/:name`, and `/healthz` onto that single function using query keys, and
matching static headers preserve font caching and `nosniff` behavior.

To avoid two copies of the state machine, contracts client, and evidence formatting,
the former `web/server.mjs` logic is split into `web/demo-core.mjs` (shared engine and
preflight) and `web/demo-api.mjs` (HTTP-agnostic routing, JSON headers, cooldown,
error shaping). `web/server.mjs` remains the local Node adapter (static serving and
evidence append); `api/demo.mjs` is the Vercel Web Standard `fetch` adapter. Both use
the same JSON shapes and error messages as before, so `web/public/app.js` is unchanged.

Public deployment metadata moves to committed `config/testnet.mjs` (public addresses
and contract ids only). The local server still prefers `deployments/<name>.json` when
present, so `npm run setup` workflows are unchanged, while a fresh clone or Vercel
deployment can read state and accept scenario writes without ignored files. Secrets
stay only in environment variables (`DEMO_*_SECRET`); `.env.example` documents the
names, and no key material is committed. Node is pinned to `24.x` in `package.json`,
the lockfile, CI, and thus Vercel, because Vercel otherwise defaults to Node 26, whose
`fetch` negotiates HTTP/2 with empty `statusText`.

Hosted limitations are explicit: evidence is returned but not appended (read-only
filesystem), `lastRun`/queue/cooldown live per warm instance (no distributed lock), and
the unauthenticated scenario writes spend throwaway testnet keys, so the deployment is
demo-only. The repository was imported and deployed to Vercel by its owner on
2026-12-16 at <https://unqueue-one.vercel.app/>; read-only UI/API behavior was verified
live (`VERIFIED-FACTS.md` §13). No Vercel credentials were used from this environment,
and hosted scenario writes remain unverified until the six `DEMO_*_SECRET` environment
variables are added to that Vercel project and it is redeployed.

## D-024 — Hosted guided sandbox: per-session contracts, browser-held keys, stateless HMAC sessions

**Accepted 2026-12-17.** The judge-facing page needed a hands-on path that proves the
protocol without a wallet, without sharing the demo's shared vault state, and without a
database. The sandbox gives each visitor their own vault and discount book on testnet,
ten guided on-chain steps, and live balances.

**Isolation.** Every session deploys a fresh `redemption-vault` and `discount-book` from
the Wasm hashes committed in `config/testnet.mjs`. The mock UNQRWA and UNQUSD classic
assets, the admin, the issuer agent and the redemption account stay shared; per-session
assets would multiply Friendbot and issuer transactions without adding product signal.
The isolated contracts mean a visitor's epoch, receipt and bids cannot interfere with the
shared demo scenarios or another visitor's session.

**Keys.** Holder and LP keypairs are generated in the browser with WebCrypto Ed25519 and
encoded as Stellar StrKeys locally (`web/public/sandbox-keys.js`). The server uses those
secrets only for the setup trustlines and the holder/LP steps that the visitor triggers,
then drops them. They are stored in the visitor's `localStorage` so a reload keeps the
session, and are never written to the repository, logged, returned in a response, or
embedded in the session token. Admin, issuer-agent and both issuer roles come from
`DEMO_ADMIN_SECRET`, `DEMO_AGENT_SECRET`, `DEMO_RWA_ISSUER_SECRET` and
`DEMO_USDC_ISSUER_SECRET`; the meta endpoint exposes only `valid` / `missing` /
`invalid` per role.

**Stateless sessions.** All session state lives on-chain and is re-read on every request,
so the same code works on a Vercel function with no KV store. The browser receives a
base64url payload (`v`, `vault`, `book`, `holder`, `lp`, `iat`, `exp`) signed with
HMAC-SHA256 under a key derived from the admin and agent secrets. The token is a public
identifier plus an expiry, not a credential containing key material; deriving the key
from existing secrets avoided adding another environment variable. Defaults are a 45 s
deposit cutoff (`DEMO_SANDBOX_CUTOFF_SECONDS`), a 1800 s token lifetime
(`DEMO_SANDBOX_TTL_SECONDS`) and a 60 s per-client session cooldown
(`DEMO_SANDBOX_COOLDOWN_MS`).

**Fixed step machine.** `SANDBOX_STEPS` defines ten steps and `SANDBOX_AMOUNTS` fixes the
7-decimal amounts, so the UI copy, the server gate and the expected outcome cannot drift.
`deriveStepStates` maps chain state to `done`, `ready`, `locked`, `waiting` or `expired`
on every request; `runStep` re-derives before signing and returns 409 `done`/`locked`/
`waiting`/`expired`, 403 for a holder/LP secret that does not match the token, 422 with a
stable contract error name and code, and 404 for an unknown step. The browser UI polls
every 5 s, renders the countdown locally, and restores the saved record after a reload.

**Limits, disclosed.** The sandbox is unauthenticated and spends throwaway testnet keys;
anyone with the URL can provision a session, bounded by the cooldown. The token is a
bearer capability for its 30-minute lifetime, so anyone who can read that browser's
`localStorage` can run its steps; it still cannot move funds anywhere except through the
session's own contract rules. Cooldowns are per warm Vercel instance, not distributed.
Provisioning depends on Friendbot and testnet latency, and the 45 s window means a slow
run can consume the deposit window before `close-epoch`; the UI offers a fresh sandbox.
Hosted use requires the six `DEMO_*_SECRET` variables and a redeploy, and the hosted
function does not append evidence to the repository.

**Alternatives rejected.** A Freighter/wallet flow adds install friction and would hide
the exact keys the sandbox is demonstrating. Server-generated holder keys would make the
server a custodian. CLI-driven per-visitor deployment cannot run on Vercel. A session
registry contract would add a fourth deployed contract and a cleanup problem for a
feature whose state already lives in the session's vault and book.

**Verification.** A local Chromium run completed all ten steps at 10/10 with holder
UNQUSD 9.90, LP UNQUSD 10.10, zero receipts, zero vault and book balances, epoch
`Settled`, 24 explorer-linked transactions, four session links and no console errors. A
hosted Vercel session then completed the same 10/10 path, including a real 22 s
`close-epoch` waiting/retry cycle. A Node HTTP probe confirmed meta, token, ordering and
session-validation status codes, including the pre-cutoff `close-epoch` 409 with
`retry-after`. Details are in `VERIFIED-FACTS.md` §14; endpoints and amounts are in the
README.
