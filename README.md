# Unqueue

**Permissionless exit liquidity for gated real-world assets on Stellar.**

> Status: **in build** (started 2026-12-15 for Stellar Hacks: Full Orbit; submission
> deadline 2026-12-29 20:00 UTC). This README is finalized on Dec 27. Facts behind the
> design live in [`docs/VERIFIED-FACTS.md`](docs/VERIFIED-FACTS.md).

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

Filled in as milestones land (final version Dec 27). Planned rows:

| Criterion | Where to look |
|---|---|
| Working product | Live demo (no wallet) — link TBD · contracts on testnet — IDs TBD |
| Innovation | Gated classic asset → unrestricted receipts + open discount book; see `docs/PRIOR_ART.md` |
| Market fit | Problem, wedge and disclosures — `README.md` §Problem / §Disclosures |
| Code quality | Rust workspace tests, JS tests, CI, invariant-to-test matrix, `docs/VERIFIED-FACTS.md` |

## Repository layout

```
contracts/epoch-receipt/     SEP-41 receipt token deployed per epoch by the vault
contracts/redemption-vault/  epoch lifecycle, NAV guard, funding, claims
contracts/discount-book/     USDC-escrowed discount bid book
contracts/common/            shared rounding math + TTL constants
scripts/                     Node ESM setup / e2e / spike / checks
web/                         one-click demo server + static UI
docs/                        sources, verified facts, architecture, decisions, plan,
                             prior art, testnet evidence
references/                  local reference shelf (gitignored) + README
```

## Build and test

Requirements: Rust 1.98.1 with target `wasm32v1-none`, `stellar-cli 30.0.1`
(`winget install Stellar.StellarCLI`), Node >= 22.12 (tested on 24.20.0), npm.

```powershell
# Wasm must be built before Rust tests (vault tests deploy the receipt Wasm)
stellar contract build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings

npm install
npm test
```

## Disclosures (mock components)

- The RWA issuer, issuer agent, redemption proceeds and USDC are **mocked on testnet**
  with classic assets under throwaway keys. No real RWA, no real USDC.
- The classic asset issuers set `AUTH_REQUIRED`, `AUTH_REVOCABLE` and
  `AUTH_CLAWBACK_ENABLED` so the gate, freeze and clawback paths are real on-chain
  behavior of the Stellar Asset Contract.
- Testnet keys used by the one-click demo are generated for the demo and held by the
  demo server; they have no value.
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
