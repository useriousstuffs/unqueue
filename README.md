<img src="web/public/logo-mark.svg" alt="Unqueue" width="96" height="96">

# Unqueue

**Market-priced exit liquidity for issuer-gated real-world assets on Stellar.**

Unqueue is an on-chain redemption vault and discount market for tokenized real-world
assets (RWAs) that trade under issuer-controlled Stellar trustlines. A holder deposits
the gated RWA into an open epoch and receives a transferable SEP-41 receipt 1:1. That
receipt can be sold immediately to a USDC liquidity provider at a market-clearing
discount, or held until the issuer funds the epoch with the actual proceeds from
redeeming the underlying asset. Settlement is pro-rata against those proceeds, with an
on-chain floor.

The issuer still controls who can hold the RWA: it explicitly authorizes the vault as a
redemption counterparty. Unqueue does not bypass KYC. It makes the waiting period
liquid and priceable.

> **Status:** working testnet build for Stellar Hacks: Full Orbit. The contracts are
> deployed on Stellar testnet, all five guided scenarios are verified live, and the
> no-wallet Exit Clearing House UI is live at
> [unqueue-one.vercel.app](https://unqueue-one.vercel.app/). The same page hosts a
> ten-step [guided sandbox](#hosted-guided-sandbox) with per-visitor contracts. See
> [live testnet deployment](#live-testnet-deployment) and [transaction
> evidence](docs/TESTNET-EVIDENCE.md).

> **Reviewer walkthrough:** [Getting started with the hosted UI](docs/GETTING-STARTED.md)
> — one screenshot per on-chain step, from **Start sandbox** to **Settled**.

## The problem

Gated classic Stellar assets (`AUTH_REQUIRED`, `AUTH_REVOCABLE`,
`AUTH_CLAWBACK_ENABLED`) can only move between issuer-approved accounts. A holder who
wants out must wait for the issuer's redemption process, often days or weeks. Other
investors cannot buy the claim because they are not on the issuer's allowlist, so the
waiting period has no secondary market.

Unqueue separates custody from liquidity:

- The **redemption vault** holds the gated RWA and is the only new holder the RWA
  issuer needs to approve.
- The **epoch receipt** is an unrestricted SEP-41 token, so the redemption claim can
  trade without new issuer KYC.
- **Liquidity providers** compete to buy receipts at a discount in USDC, giving holders
  an immediate exit.
- The issuer funds the epoch with the **actual proceeds** from redemption, and receipt
  holders share them pro-rata.

## How it works

1. **Authorize once.** The issuer authorizes the redemption vault as a holder of its
   classic asset. The vault is the issuer's redemption counterparty; individual buyers
   of receipts never need to join the issuer's allowlist.
2. **Deposit and receive a receipt.** During an open epoch, an authorized holder
   deposits RWA into the vault and receives a SEP-41 epoch receipt 1:1. Each epoch has
   its own receipt contract, deployed by the vault.
3. **Exit early or hold.** The holder can fill a firm USDC bid in the discount book at a
   chosen discount, or keep the receipt until settlement. LPs escrow USDC when they post
   bids, so a fill is atomic.
4. **Settle against actual proceeds.** After the epoch cutoff, anyone can close the
   epoch. The issuer's redemption agent attests the NAV and funds the epoch with the
   USDC it actually received from redeeming the RWA. The contract enforces an on-chain
   payout floor relative to the attested NAV.
5. **Claim pro-rata.** Receipt holders — original holders or LPs who bought at a
   discount — burn their receipts and claim their share of the actual payout. The last
   claimer receives the rounding dust.

```mermaid
flowchart LR
  subgraph Issuer["Issuer domain"]
    RWA["Gated RWA<br/>classic asset + SAC"]
    Agent["Issuer agent<br/>NAV + redemption"]
    Redemption["Redemption account"]
  end

  subgraph Market["Market participants"]
    Holder["RWA holder"]
    LP["Liquidity provider"]
  end

  subgraph Protocol["Unqueue contracts"]
    Vault["Redemption vault<br/>epochs + RWA custody"]
    Receipt["Epoch receipt<br/>SEP-41, transferable"]
    Book["Discount book<br/>USDC-escrowed bids"]
  end

  RWA -.->|"issuer authorizes vault"| Vault
  Holder -->|"request: deposit RWA"| Vault
  Vault -->|"deploy + mint 1:1"| Receipt
  Holder -->|"fill bid (sell receipts)"| Book
  LP -->|"post_bid (escrow USDC)"| Book
  Book -->|"USDC at discount"| Holder
  Book -->|"receipts"| LP
  Agent -->|"open_epoch / attest_nav / fund_epoch"| Vault
  Vault -->|"RWA on fund_epoch"| Redemption
  Redemption -->|"actual USDC proceeds"| Agent
  Holder -->|"claim"| Vault
  LP -->|"claim"| Vault
  Vault -->|"pro-rata USDC"| Holder
  Vault -->|"pro-rata USDC"| LP
```

### Contracts

| Contract | Responsibility |
|---|---|
| `redemption-vault` | Epoch state machine, RWA custody, NAV guard, funding, claims |
| `epoch-receipt` | SEP-41 receipt token, one contract per epoch, deployed by the vault |
| `discount-book` | Receipt registry, firm USDC-escrowed bids, atomic fills |
| `unqueue-common` | Shared rounding and wide math, TTL constants, unit tests |

The full design — actors, storage, entrypoints, authorization paths, and invariants — is
in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### Safety properties

- NAV attestations must advance in time, cannot decrease, and upward moves are capped
  by a step limit; funding must meet the NAV floor computed from a fresh attestation.
- An issuer freeze blocks new requests and funding with `RwaNotAuthorized`. A clawback
  (or any shortfall) creates an explicit `UnfundedUnits` deficit that blocks new
  requests, epoch opening, and funding until the RWA is restored.
- Epoch caps and cutoffs are enforced on-chain. Pausing blocks only new deposits and
  opening epochs; closing, NAV attestation, funding, and claims continue.
- External token movements are balance-delta checked; the vault never trusts a transfer
  result without verifying the balance change.

Every property is mapped to a named Rust test in [Test coverage](#test-coverage).

## Live testnet deployment

Deployed on **2026-12-15** with throwaway identities and disclosed mock assets. Public
deployment metadata is committed in [`config/testnet.mjs`](config/testnet.mjs);
transaction evidence is in [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md). All
five demo scenarios were re-verified live on **2026-12-16**.

| Component | Testnet address |
|---|---|
| Redemption vault | `CBPGA6G3V5GQK2MDHPIBZQ2CBLEIPREKFC3IZTGCGJGUW6GL5IWWGPNX` |
| Discount book | `CDIARSHEBO4P3RLJLWZBIKJCH5OHYZYGGC35LODELTI6TV6CSC5K6N6M` |
| Mock RWA SAC (`UNQRWA`) | `CC5LI2X3YYUUSDD6GJENJX6VOIUQUY22RX4I5PTGGG4T6V2JLX7HKYJV` |
| Mock USDC SAC (`UNQUSD`) | `CCSYM3DKOUWVHYWQJP6SZHQT3CWBNB6ZQ2UULBFBX5EVTDWIBROOC225` |

Representative lifecycle transactions: [open
epoch](https://stellar.expert/explorer/testnet/tx/415c57e053c391af85d1fe9446536f0b73652e165401b081b0ed17c04bd86100),
[nested-auth
fill](https://stellar.expert/explorer/testnet/tx/db3804612e69de60f20edb243c02563e466d9904e087ab5ab0ef924c781b9768),
[funding](https://stellar.expert/explorer/testnet/tx/da752f1e9cd273dc0e588403bb5ab883c1acc69717e662df9c7fb3a62f135ea7),
[holder
claim](https://stellar.expert/explorer/testnet/tx/43e9ab6fe3bfb9795390ea4dcb20ec7fdae263293221f86f987d58fcbc778008),
[LP
claim](https://stellar.expert/explorer/testnet/tx/d2cbc3c84cfedfef819387f9025eb9f1b115ee5beb77389130a4e4a50b0ae762).
The five demo runs each have a `Demo API` section in the evidence log with every
confirmed step linked.

## Run the demo

**Hosted demo:** <https://unqueue-one.vercel.app/>. It reads live testnet state from
[`config/testnet.mjs`](config/testnet.mjs); write scenarios need the six
`DEMO_*_SECRET` variables in the Vercel project (see [Deploy on
Vercel](#deploy-on-vercel)).

The no-wallet Exit Clearing House UI is plain HTML, CSS, and browser JavaScript with no
build step and no CDN dependency. Locally, it reads public testnet metadata from the
committed [`config/testnet.mjs`](config/testnet.mjs), or from a local
`deployments/testnet.json` when one exists.

```powershell
npm install
npm start
# open http://localhost:8080
```

State reads work immediately. Write scenarios need the throwaway demo keys in the server
environment; copy `.env.example`, fill in the values, and load them:

```powershell
Copy-Item .env.example .env
# edit .env with the six DEMO_*_SECRET values, then:
node --env-file=.env web/server.mjs
```

Never commit `.env` or real keys. Without secrets, the UI still renders live state and a
scenario fails fast with the name of the missing `DEMO_*_SECRET`.

Before a write scenario runs, the server checks only the roles that scenario signs with:

| Scenario | Required roles |
|---|---|
| `normal`, `book` | `admin`, `agent`, `holder`, `lp` |
| `freeze` | `agent`, `rwaIssuer`, `holder` |
| `clawback` | `agent`, `holder`, `rwaIssuer` |
| `cap` | `agent`, `holder` |

`DEMO_USDC_ISSUER_SECRET` is not used by scenario preflight or writes; it is listed with
the other five so the full throwaway demo role set is configured.

### Demo scenarios

The API exposes `/api/state`, `/api/scenario/<name>`, and `/healthz`. The five guided
paths are:

| Scenario | Path | What it proves on testnet |
|---|---|---|
| Normal T+1 | `normal` | Full lifecycle: open, deposit, register, post and fill a 90%-of-par bid, close, attest NAV, fund, holder and LP claims |
| Gate rollover | `freeze` | Issuer freeze rejects a new request with `RwaNotAuthorized (#14)`, then re-authorization resumes it |
| Freeze / clawback | `clawback` | Issuer clawback creates a shortfall; requests fail with `RwaShortfall (#13)` until RWA is restored |
| Capacity cap | `cap` | Epoch accepts its cap and rejects the next unit with `CapExceeded (#11)` |
| Open book | `book` | Registers a receipt market, escrows a USDC bid, reads the order book back, and leaves one active bid |

Scenarios run serially with a 10-second per-client cooldown (configurable via
`DEMO_SCENARIO_COOLDOWN_MS`). Each run returns step-by-step explorer links. The local
server also appends its public transaction log to
[`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md).

### Hosted guided sandbox

The same page also runs a hosted, no-wallet sandbox that gives each visitor an
isolated vault and discount book on testnet. Holder and LP keys are generated in the
browser with WebCrypto Ed25519 and stored only in that browser's `localStorage`;
server-held admin, issuer-agent and issuer roles come from four of the six
`DEMO_*_SECRET` variables. No secret is written to the repository, returned by the
API, logged, or embedded in the session token.

The browser uses three route patterns (`cache-control: no-store`):

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /api/sandbox/state` | none | Readiness meta: `ready`, per-role `secrets` status, the ten `steps`, fixed `amounts`, `cutoffSeconds`, `ttlSeconds`, `explorer` |
| `GET /api/sandbox/state` | `x-unqueue-sandbox-token` | Session `session`, on-chain `snapshot` (balances, epoch, NAV, book) and derived `progress` |
| `POST /api/sandbox/session` | JSON `{ holderSecret, lpSecret }` | Fund the two throwaway accounts, authorize trustlines, deploy a fresh vault and book from the committed Wasm hashes, mint mock assets, and return the session token |
| `POST /api/sandbox/step/:name` | `x-unqueue-sandbox-token` plus `holderSecret` or `lpSecret` for holder/LP steps | Run one guided step; return the new snapshot, progress and transaction links |

The session token is a base64url payload (`v`, `vault`, `book`, `holder`, `lp`, `iat`,
`exp`) plus an HMAC-SHA256 signature keyed from `DEMO_ADMIN_SECRET` and
`DEMO_AGENT_SECRET`. It identifies public keys and contract IDs only; it contains no
key material. Every read re-queries testnet, so the server keeps no session store and
the same code runs as a Vercel function.

The ten guided steps, in order:

| # | Step (`data-sandbox-step`) | Signer | Effect |
|---|---|---|---|
| 1 | `open-epoch` | server (`issuer_agent`) | Open epoch 1 with a 100 UNQRWA cap and a 45 s deposit cutoff |
| 2 | `deposit` | your holder key | Lock 10 mock UNQRWA; mint 10 epoch receipts 1:1 |
| 3 | `register-receipt` | server (`admin`) | Register the epoch receipt in this session's book |
| 4 | `post-bid` | your LP key | Escrow 0.9 mock UNQUSD for 1 receipt at 90% of par |
| 5 | `fill` | your holder key | Sell 1 receipt for 0.9 UNQUSD; keep 9 receipts |
| 6 | `close-epoch` | server (`admin`) | Close epoch 1 after the deposit cutoff |
| 7 | `attest-nav` | server (`issuer_agent`) | Attest NAV 1.00 UNQUSD per UNQRWA |
| 8 | `fund-epoch` | server (`issuer_agent`) | Fund 10 UNQUSD for 10 receipts |
| 9 | `holder-claim` | your holder key | Burn 9 receipts; receive 9.00 UNQUSD |
| 10 | `lp-claim` | your LP key | Burn 1 receipt; receive 1.00 UNQUSD and settle the epoch |

Final balances, in 7-decimal base units:

| Account | UNQRWA | UNQUSD | Receipts |
|---|---|---|---|
| Holder | 0 (`0`) | 9.90 (`99000000`) | 0 (`0`) |
| LP | — | 10.10 (`101000000`) | 0 (`0`) |
| Vault | 0 (`0`) | 0 (`0`) | — |
| Book escrow | — | 0 (`0`) | — |

Defaults: `DEMO_SANDBOX_CUTOFF_SECONDS=45` (deposit window from `open_epoch`),
`DEMO_SANDBOX_TTL_SECONDS=1800` (session token lifetime) and
`DEMO_SANDBOX_COOLDOWN_MS=60000` (one new session per client per minute). Out-of-order
actions return 409 with `details.status` set to `locked`, `done`, `waiting` or
`expired`; a waiting `close-epoch` also sets `retry-after`. Missing or invalid tokens
return 401, a holder/LP secret that does not match the token returns 403, unknown steps
return 404, on-chain rejections return 422 with the contract name and stable code (for
example `Slippage (#11)`), and expired sessions return 410.

Hosted requirements are the six Vercel variables listed in [Deploy on
Vercel](#deploy-on-vercel): `DEMO_ADMIN_SECRET`, `DEMO_AGENT_SECRET`,
`DEMO_HOLDER_SECRET`, `DEMO_LP_SECRET`, `DEMO_RWA_ISSUER_SECRET` and
`DEMO_USDC_ISSUER_SECRET`. Sandbox setup signs with admin, agent, `rwaIssuer` and
`usdcIssuer`; the environment `holder` and `lp` keys are still used by the stress
tests. The three Wasm hashes in `config/testnet.mjs` must be present, but Vercel runs
no build step.

Local verification on **2026-12-17** started `PORT=8091 node web/server.mjs` with the
six keys loaded from the local Stellar CLI identities and drove the real UI through
all ten steps in Chromium. The run reached 10/10 with the balances above, 24
transaction rows (14 setup + 10 steps) with full
`stellar.expert/explorer/testnet/tx/...` links, explorer links for the holder, LP,
vault and book, epoch status `Settled`, and no console errors. A hosted run on
**2026-12-17** at [unqueue-one.vercel.app](https://unqueue-one.vercel.app/) completed
the same 10/10 path, including a real `close-epoch` waiting/retry cycle (22 s). A
separate Node probe against a second local instance with a 180 s cutoff (so the
pre-cutoff condition is deterministic) confirmed the endpoint behavior listed above,
including the `close-epoch` 409 with `retry-after`; the default 45 s meta was read from
the 8091 instance. See [`docs/VERIFIED-FACTS.md`](docs/VERIFIED-FACTS.md) §14 and
[`docs/DECISIONS.md`](docs/DECISIONS.md) D-024.

### Deploy on Vercel

The repository is ready for a plain GitHub import and is deployed at
[unqueue-one.vercel.app](https://unqueue-one.vercel.app/); no CLI or build step is
required.

1. Import the repository in Vercel and keep the root directory at the repo root.
2. Leave the framework as **Other** and the build command empty. `vercel.json` already
   sets `framework: null`, `buildCommand: ""`, and `outputDirectory: "web/public"`.
3. Add the six `DEMO_*_SECRET` environment variables from `.env.example` to
   **Production** and **Preview**. The page and `/api/state` work before the secrets are
   added; write scenarios need them. Redeploy after adding variables.
4. Deploy. `/api/state`, `/api/scenario/<name>`, and `/healthz` are rewritten to the
   single Node function `api/demo.mjs` (Node 24.x, `maxDuration: 200`).

Hosted behavior differs from the local server in three ways:

- **Read-only filesystem:** runs are returned to the UI but not appended to
  `docs/TESTNET-EVIDENCE.md`.
- **Per-instance state:** `lastRun`, the run queue, and the cooldown live in function
  memory; concurrent requests can hit different warm instances.
- **Public testnet writes:** the deployment is unauthenticated and uses throwaway keys.
  Anyone with the URL can trigger cooldown-limited scenarios. Do not reuse these keys
  or this setup for anything of value.

If `npm run setup` creates a new testnet deployment, update the public fields in
[`config/testnet.mjs`](config/testnet.mjs) (contract IDs and public accounts only) so
hosted reads and writes target it.

Optional overrides: `DEMO_SCENARIO_COOLDOWN_MS` (default `10000`),
`DEMO_STATE_TIMEOUT_MS` (default `30000`), `DEMO_SCENARIO_TIMEOUT_MS` (default
`180000`), `STELLAR_RPC_URL`, and `STELLAR_NETWORK_PASSPHRASE`. Deployment facts are
recorded in [`docs/VERIFIED-FACTS.md`](docs/VERIFIED-FACTS.md) §13 and
[`docs/DECISIONS.md`](docs/DECISIONS.md) D-023.

## Build and test

Requirements: Rust 1.98.1 with target `wasm32v1-none`, `stellar-cli 30.0.1`
(`winget install Stellar.StellarCLI`), Node 24.x (pinned in `package.json` and CI), and
npm.

```powershell
# Wasm must be built before Rust tests: vault tests load the receipt Wasm.
stellar contract build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings

npm install
npm test
```

After building Wasm, verify the live deployment without submitting a transaction:

```powershell
npm run demo-check
```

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
                             prior art, testnet evidence
references/                  local reference shelf (gitignored) + README
```

## Test coverage

The Rust suites contain named tests for every invariant in
[`docs/ARCHITECTURE.md` §8](docs/ARCHITECTURE.md#8-invariants-each-has-a-test). This
matrix is the audit map used for the final build:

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

Run `stellar contract build` before `cargo test --workspace`; the vault tests load the
compiled receipt Wasm.

## Disclosures

- The RWA issuer, issuer agent, redemption proceeds, and USDC are **mocked on testnet**
  with classic assets under throwaway keys. No real RWA, no real USDC.
- The classic asset issuers set `AUTH_REQUIRED`, `AUTH_REVOCABLE`, and
  `AUTH_CLAWBACK_ENABLED`, so the gate, freeze, and clawback paths are real on-chain
  behavior of the Stellar Asset Contract.
- Throwaway testnet keys for the demo roles were generated for this project and are
  loaded into the demo server process environment at launch. They never enter the
  repository and have no value.
- Unqueue does not bypass issuer KYC of the underlying RWA. The issuer explicitly
  authorizes the vault; the receipts are deliberately unrestricted so the redemption
  claim can trade.

## Prior art

Octarine Settlement's `redemption_vault` / `claim_token` is the nearest prior work:
a per-batch SEP-41 claim token, issuer-funded payout, and NAV floor. Unqueue differs by
targeting issuer-gated classic assets end-to-end (SAC authorization, freeze/clawback
shortfall accounting) and adding an open, permissionless USDC discount bid book. The
full comparison is in [`docs/PRIOR_ART.md`](docs/PRIOR_ART.md).

## Documentation

| Document | What it covers |
|---|---|
| [`docs/GETTING-STARTED.md`](docs/GETTING-STARTED.md) | Reviewer walkthrough of the hosted UI with one screenshot per on-chain step |
| [`docs/BRAND.md`](docs/BRAND.md) | Logo files, palette, clear space, and usage rules |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Actors, contracts, storage, entrypoints, authorization, invariants |
| [`docs/VERIFIED-FACTS.md`](docs/VERIFIED-FACTS.md) | Protocol, SDK, CLI, demo, sandbox, and deployment facts checked before use |
| [`docs/SOURCES.md`](docs/SOURCES.md) | Pinned toolchain versions, official docs, reference repos |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Product and engineering decisions with rationale |
| [`docs/TESTNET-EVIDENCE.md`](docs/TESTNET-EVIDENCE.md) | Contract IDs and transaction hashes |
| [`docs/PRIOR_ART.md`](docs/PRIOR_ART.md) | Competitive comparison |
| [`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md) | Milestones and verification gates |

## License

MIT — see [LICENSE](LICENSE).
