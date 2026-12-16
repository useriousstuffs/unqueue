# Unqueue

**Permissionless exit liquidity for gated real-world assets on Stellar.**

> Status: **working testnet build** for Stellar Hacks: Full Orbit (started 2026-12-15;
> submission deadline 2026-12-29). Contracts are live on testnet, all five guided demo
> scenarios are verified live, and the no-wallet Exit Clearing House UI is included.
> Facts behind the design live in [`docs/VERIFIED-FACTS.md`](docs/VERIFIED-FACTS.md).

Gated classic Stellar assets (`AUTH_REQUIRED`, `AUTH_REVOCABLE`,
`AUTH_CLAWBACK_ENABLED`) can only move between issuer-approved accounts. A holder who
wants out must queue with the issuer for days or weeks, and nobody else can buy the
claim because they are not on the issuer's allowlist.

Unqueue turns the wait into a transferable, market-priced claim:

1. The issuer authorizes the **redemption vault** as a holder of its classic asset.
2. A holder deposits the RWA into an open epoch and receives an unrestricted
   **SEP-41 epoch receipt** 1:1.
3. Anyone can post firm **USDC bids** at a discount in an on-chain **bid book**; a
   holder can sell receipts instantly without either side needing new issuer KYC.
4. After the epoch cutoff, the issuer's redemption agent attests the NAV and funds the
   epoch with the **actual USDC received** from redeeming the RWA, subject to an
   on-chain floor. Receipt holders (including LPs who bought at a discount) claim
   their pro-rata share.

Read more: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) ·
[`docs/PRIOR_ART.md`](docs/PRIOR_ART.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md) ·
[`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md).

## For judges

| Criterion | Where to look |
|---|---|
| Working product | No-wallet demo (`npm start` → `http://localhost:8080` or a Vercel import), all five live testnet scenarios, [deployed contracts](#live-testnet-deployment) and [transaction evidence](docs/TESTNET-EVIDENCE.md) |
| Innovation | Gated classic asset → unrestricted SEP-41 receipts + permissionless USDC discount book with an on-chain payout floor: [architecture](docs/ARCHITECTURE.md), [prior art](docs/PRIOR_ART.md) |
| Market fit | Problem, wedge and disclosures below; design rationale in [DECISIONS.md](docs/DECISIONS.md) and [PRIOR_ART.md](docs/PRIOR_ART.md) |
| Code quality | Rust workspace tests + Node tests + CI, [invariant-to-test matrix](#invariant-coverage), checked facts in [VERIFIED-FACTS.md](docs/VERIFIED-FACTS.md) and [SOURCES.md](docs/SOURCES.md) |

### Screenshots

![Unqueue Exit Clearing House landing page with live epoch receipt](docs/screenshots/exit-clearing-house-hero.png)

*Exit Clearing House landing page. The hero receipt is populated from live testnet vault
state (epoch 14, closed after the gate-rollover run on 2026-12-16).*

![Unqueue proof lab showing five live scenarios and a verified gate-rollover run](docs/screenshots/proof-lab.png)

*Proof lab: five guided testnet scenarios, the latest verified run (gate rollover), and
its public transaction log.*

### Live testnet deployment

Deployed on **2026-12-15** with throwaway identities and disclosed mock assets. The
deployment metadata is intentionally local/ignored; the public addresses are committed
in [`config/testnet.mjs`](config/testnet.mjs) (used by the demo server and Vercel
deployment) and transaction evidence is committed in
[`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md). All five
demo scenarios were re-verified live against this deployment on **2026-12-16**.

| Component | Testnet address |
|---|---|
| Redemption vault | `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX` |
| Discount book | `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M` |
| Mock RWA SAC (`UNQRWA`) | `CC5LI2X3YYUUSDD6GJENJX6VOIUQUY22RX4I5PTGGG4T6V2JLX7HKYJV` |
| Mock USDC SAC (`UNQUSD`) | `CCSYM3DKOUWVHYWQJP6SZHQT3CWBNB6ZQ2UULBFBX5EVTDWIBROOC225` |

Lifecycle e2e evidence: [open epoch](https://stellar.expert/explorer/testnet/tx/415c57e053c391af85d1fe9446536f0b73652e165401b081b0ed17c04bd86100),
[nested-auth fill](https://stellar.expert/explorer/testnet/tx/db3804612e69de60f20edb243c02563e466d9904e087ab5ab0ef924c781b9768),
[funding](https://stellar.expert/explorer/testnet/tx/da752f1e9cd273dc0e588403bb5ab883c1acc69717e662df9c7fb3a62f135ea7),
[holder claim](https://stellar.expert/explorer/testnet/tx/43e9ab6fe3bfb9795390ea4dcb20ec7fdae263293221f86f987d58fcbc778008),
[LP claim](https://stellar.expert/explorer/testnet/tx/d2cbc3c84cfedfef819387f9025eb9f1b115ee5beb77389130a4e4a50b0ae762).
The five demo scenarios each have a `Demo API` section at the end of
[`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) with every confirmed step linked.

## Repository layout

```
contracts/epoch-receipt/     SEP-41 receipt token deployed per epoch by the vault
contracts/redemption-vault/  epoch lifecycle, NAV guard, funding, claims
contracts/discount-book/     USDC-escrowed discount bid book
contracts/common/            shared rounding math + TTL constants
scripts/                     Node ESM setup / e2e / spike / checks
web/                         demo engine + API dispatcher, local server, static UI
api/                         Vercel function entry point for the demo API
config/                      committed public testnet deployment metadata
docs/                        sources, verified facts, architecture, decisions, plan,
                             prior art, testnet evidence, screenshots
references/                  local reference shelf (gitignored) + README
```

## Build and test

Requirements: Rust 1.98.1 with target `wasm32v1-none`, `stellar-cli 30.0.1`
(`winget install Stellar.StellarCLI`), Node 24.x (pinned in `package.json` and CI;
tested on v24.20.0), npm.

```powershell
# Wasm must be built before Rust tests (vault tests deploy the receipt Wasm)
stellar contract build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings

npm install
npm test
```

## Run the no-wallet demo server

The server reads public testnet deployment metadata from the committed
`config/testnet.mjs` (contract ids and public addresses only) or from a local
`deployments/testnet.json` if it exists, and serves the static Exit Clearing House UI
at `http://localhost:8080`.

- **State reads** (`GET /api/state`) need no secrets and work with only the public
  deployment metadata.
- **Scenario writes** (`POST /api/scenario/<name>`) sign testnet transactions with the
  throwaway demo keys. Copy `.env.example` to a git-ignored `.env`, fill in the
  values, and load them into the server environment — never commit them:

```powershell
Copy-Item .env.example .env
# edit .env with the six DEMO_*_SECRET values, then:
node --env-file=.env web/server.mjs
```

Or set the six variables in the shell before `npm start`:

```powershell
$env:DEMO_ADMIN_SECRET = "S..."
$env:DEMO_AGENT_SECRET = "S..."
$env:DEMO_HOLDER_SECRET = "S..."
$env:DEMO_LP_SECRET = "S..."
$env:DEMO_RWA_ISSUER_SECRET = "S..."
$env:DEMO_USDC_ISSUER_SECRET = "S..."
npm start
```

Without the secrets the UI still renders live testnet state, and starting a scenario
fails fast with a message naming the missing `DEMO_*_SECRET`.

Before running a write scenario, the server checks only the roles that scenario signs
with: `normal` and `book` need `admin`, `agent`, `holder`, and `lp`; `freeze` needs
`agent`, `rwaIssuer`, and `holder`; `clawback` needs `agent`, `holder`, and `rwaIssuer`;
`cap` needs `agent` and `holder`. `DEMO_USDC_ISSUER_SECRET` is not read by scenario
preflight or writes (`npm run setup` uses the Stellar CLI identity store instead); it
is listed in `.env.example` with the other five so the full throwaway demo role set is
configured. Setting all six keeps setup and the demo path aligned.

Open `http://localhost:8080`. The demo API exposes `/api/state`, `/api/scenario/<name>`,
and `/healthz`. The five scenario paths are:

| Scenario | Path | What it proves on testnet |
|---|---|---|
| Normal T+1 | `normal` | Full lifecycle: open, deposit, register, post/fill a 90% bid, close, attest NAV, fund, holder and LP claims |
| Gate rollover | `freeze` | Issuer freeze rejects a new request with `RwaNotAuthorized (#14)`, then re-authorization resumes it |
| Freeze / clawback | `clawback` | Issuer clawback creates a shortfall; requests fail with `RwaShortfall (#13)` until RWA is restored |
| Capacity cap | `cap` | Epoch accepts its cap and rejects the next unit with `CapExceeded (#11)` |
| Open book | `book` | Registers a receipt market, escrows a USDC bid, reads the order book back, and leaves one active bid |

Scenarios run serially with a 10-second per-client cooldown (configurable via
`DEMO_SCENARIO_COOLDOWN_MS`). Each completed run returns step-by-step explorer links; the
local server also appends its public transaction log to `docs/TESTNET-EVIDENCE.md`.

After building Wasm, verify the live deployment without submitting a
transaction:

```powershell
npm run demo-check
```

## Deploy on Vercel (GitHub import)

The repo is ready for a plain Vercel import from GitHub — no CLI, no build step, and
no local ignored files required.

1. Push the repository (including `vercel.json`, `api/demo.mjs`, `config/testnet.mjs`,
   and `web/public/`) to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository. Keep **Root
   Directory** at the repo root. Vercel should select **Other** as the framework
   preset: `vercel.json` already sets `framework: null`, an empty `buildCommand`,
   `outputDirectory: "web/public"`, and the API rewrites, so don't override the
   output directory or add a build command.
3. Under **Settings → Environment Variables**, add the six `DEMO_*_SECRET` names from
   `.env.example` to **Production** and **Preview** (testnet keys only). Values are
   only needed for write scenarios — the page and `/api/state` work immediately with
   the committed public testnet metadata even before the secrets are added. If you add
   variables after a deployment, redeploy for them to take effect.
4. Click **Deploy**. Every push to the production branch then redeploys automatically.

The hosted routes are the same as local:

- `/` serves the static Exit Clearing House from `web/public/` (HTML/CSS/JS and
  self-hosted fonts).
- `/api/state`, `/api/scenario/<name>`, and `/healthz` are rewritten by `vercel.json`
  to the single Node function `api/demo.mjs` (Node 24.x, `maxDuration: 200`, which
  covers the default 180-second scenario timeout; Hobby allows up to 300s with Fluid
  compute).
- Optional environment overrides: `DEMO_SCENARIO_COOLDOWN_MS` (default `10000`),
  `DEMO_SCENARIO_TIMEOUT_MS` (default `180000`), `STELLAR_RPC_URL`,
  `STELLAR_NETWORK_PASSPHRASE`.

Hosted behavior differs from the local server in a few deliberate ways:

- **Read-only filesystem:** completed runs are returned to the UI with every step and
  explorer link, but are not appended to `docs/TESTNET-EVIDENCE.md`. Run the local
  server to record new evidence sections.
- **Per-instance state:** `lastRun`, the serial run queue, and the per-client cooldown
  live in function memory. A warm instance serializes runs, but concurrent requests can
  land on different instances, so this is demo-grade scheduling, not a distributed lock.
- **Public testnet writes:** the deployment is unauthenticated and uses throwaway
  testnet keys. Anyone with the URL can trigger the cooldown-limited scenario writes;
  do not reuse these keys or this setup for anything of value.
- **Redeploying contracts:** if `npm run setup` creates a new testnet deployment,
  update the public fields in `config/testnet.mjs` (never secret keys or local
  deployment files) so hosted reads and writes point at the new contracts.

Verified facts and decisions behind this setup are in
[`docs/VERIFIED-FACTS.md`](docs/VERIFIED-FACTS.md) §13 and
[`docs/DECISIONS.md`](docs/DECISIONS.md) D-023.

## Invariant coverage

The Rust suites contain named tests for every invariant in
[`docs/ARCHITECTURE.md` §8](docs/ARCHITECTURE.md#8-invariants). The matrix below
is the short audit map used for the final build:

| Invariants | Representative tests |
|---|---|
| 1–3 custody, receipt issuance, and unfunded accounting | `request_moves_rwa_and_mints_receipts_one_to_one`, `fund_epoch_moves_rwa_and_usdc_and_records_payout`, `invariant_unfunded_units_equals_rwa_balance_without_donations` |
| 4–5 claims and settlement | `claim_splits_payout_and_last_claimer_takes_dust`, `claim_emits_events_including_settled_on_last_claim`, `invariant_sum_of_claims_equals_payout_for_many_holders` |
| 6 NAV monotonicity and step limit | `first_nav_attestation_rules`, `nav_must_advance_in_time_and_value_within_step_limit`, `nav_step_rounds_down` |
| 7 funding floor and actual payout | `funding_floor_view_and_rounding`, `fund_epoch_moves_rwa_and_usdc_and_records_payout`, `fund_epoch_requires_closed_epoch_and_fresh_nav` |
| 8 freeze/clawback safety and claim independence | `clawback_shortfall_blocks_requests_opening_and_funding_until_restored`, `claim_is_not_blocked_by_issuer_freeze_after_funding` |
| 9 cap and cutoff | `request_respects_cap_exactly`, `request_rejects_at_and_after_cutoff` |
| 10 pause scope | `request_fails_while_paused`, `paused_vault_still_closes_attests_funds_and_claims` |
| 11–12 SEP-41 supply, mint/burn, transfers, allowances | `supply_equals_sum_of_balances_after_a_mixed_sequence`, `transfers_are_unrestricted`, `approve_and_transfer_from_spend_allowance` |
| 13–14 book escrow and ordering | `invariant_13_escrow_conservation_across_operations`, `post_bid_escrows_usdc_and_keeps_book_sorted`, `book_views_and_pagination` |
| 15–17 fills, cancellation, and registration | `fill_checks_amounts_cap_and_slippage`, `cancel_bid_refunds_remaining_and_only_owner_can_cancel`, `post_bid_rejects_unregistered_receipt_and_bad_arguments` |

Run `stellar contract build` before `cargo test --workspace`; the vault tests
load the compiled receipt Wasm.

## Disclosures (mock components)

- The RWA issuer, issuer agent, redemption proceeds and USDC are **mocked on testnet**
  with classic assets under throwaway keys. No real RWA, no real USDC.
- The classic asset issuers set `AUTH_REQUIRED`, `AUTH_REVOCABLE` and
  `AUTH_CLAWBACK_ENABLED` so the gate, freeze and clawback paths are real on-chain
  behavior of the Stellar Asset Contract.
- Throwaway testnet keys for the demo roles were generated for this project and are
  loaded into the demo server process environment at launch. They never enter the
  repository and have no value.
- Unqueue does not bypass issuer KYC of the underlying RWA. The issuer explicitly
  authorizes the vault; the receipts are deliberately unrestricted so the redemption
  claim can trade.

## Prior art

Octarine Settlement's `redemption_vault` / `claim_token` is the nearest prior work
(per-batch SEP-41 claim token, issuer-funded payout, NAV floor). Unqueue differs by
targeting issuer-gated classic assets end-to-end (SAC authorization, freeze/clawback
shortfall accounting) and adding an open, permissionless USDC discount bid book. Full
comparison: [`docs/PRIOR_ART.md`](docs/PRIOR_ART.md).

## Working notes

- [Source manifest](docs/SOURCES.md) — pinned reference repos, doc snapshots, versions.
- [Verified facts](docs/VERIFIED-FACTS.md) — everything checked before use.
- [Testnet evidence](docs/TESTNET-EVIDENCE.md) — contract IDs and transaction hashes.
