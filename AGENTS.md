# AGENTS.md — working on Unqueue

Read this first, then `docs/ARCHITECTURE.md`, `docs/VERIFIED-FACTS.md` and
`docs/BUILD_PLAN.md`.

## Golden rules

1. **No guesses.** Before coding an API, CLI flag, version, address or protocol rule,
   confirm it in `docs/VERIFIED-FACTS.md`, the official docs under `references/docs/`,
   the pinned reference repos under `references/repos/`, or live tool output
   (`stellar ... --help`, testnet RPC). When you learn something new, add it to
   `docs/VERIFIED-FACTS.md` (and `docs/SOURCES.md` if it is a new source).
2. **Stuck?** In order: search the local shelf → write a tiny probe (test or
   `scripts/spike.mjs`) → ask the user with options + recommendation. Never silently
   pick a product behavior.
3. **Original code only.** `references/` is read-only reference material and is
   gitignored. Do not copy upstream code; standard SEP-41 interface shapes follow the
   SEP-41 spec and official token example with attribution in the header.
4. **No Python, bash-only, jq or pnpm.** Helper scripts are Node ESM (`.mjs`) and must
   run on Windows PowerShell and Linux CI with Node >= 22.12.
5. **Build order.** `stellar contract build` (Wasm) **before** `cargo test
   --workspace` — vault tests load `target/wasm32v1-none/release/epoch_receipt.wasm`.
6. **Secrets.** Never commit `.env*`, `deploy.env`, secret keys or generated
   deployment files with secrets. Testnet keys only, and they are throwaway.

## Commands

```powershell
# Existing shells: put the CLI on PATH first
$env:Path = "C:\Program Files (x86)\Stellar CLI;$env:Path"

stellar contract build                 # builds the 3 cdylib contracts (release, optimized)
cargo test --workspace                 # all Rust tests (after Wasm build)
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

npm install                            # Node 22.12+; @stellar/stellar-sdk 17.5.0 pinned
npm test                               # node --test on scripts + web logic
npm run build:wasm                     # same as stellar contract build
npm run setup                          # deploy mock assets + contracts to testnet
npm run e2e                            # full lifecycle on testnet
npm start                              # one-click demo server
```

## Layout

```
contracts/common/            unqueue-common (rlib): math, TTL constants, unit tests
contracts/epoch-receipt/     SEP-41 epoch receipt contract
contracts/redemption-vault/  epoch state machine, NAV, funding, claims
contracts/discount-book/     USDC-escrowed discount bid book
scripts/                     Node ESM: setup, e2e, spike, demo-check, lib helpers
web/                         demo server + static UI (no wallet, no build step)
docs/                        sources, verified facts, architecture, decisions, plan,
                             prior art, testnet evidence
references/                  local shelf (gitignored clones/downloads) + README
```

## Code conventions

- Rust: `#![no_std]` contracts, `publish = false`, `doctest = false`,
  `crate-type = ["lib", "cdylib"]`. Doc comment on every public entrypoint: auth,
  checks, effects, events. Errors via `#[contracterror]` with explicit codes.
- Checks-effects-interactions in every entrypoint; external token transfers are
  balance-delta checked (`TransferMismatch` on mismatch).
- Rounding helpers only from `unqueue-common` (`mul_div_floor/ceil`, `bps_floor/ceil`);
  never hand-roll rounding in contracts.
- Time is `env.ledger().timestamp()` in **whole seconds** (CAP-88 leaves Soroban
  timestamps at whole seconds). Never assume one ledger = one second.
- Tests: each invariant in `ARCHITECTURE.md` §8 has a named test. Cross-contract
  tests that need the compiled receipt Wasm run in `redemption-vault` (or a
  dedicated integration test crate); unit tests that only need native registration use
  `Env::register`.
- JS: ESM only, no build step; shared code in `scripts/lib/`; tests with
  `node --test`, no test framework dependencies.

## Definition of done for a change

- [ ] `stellar contract build` and `cargo test --workspace` pass.
- [ ] `cargo fmt --all -- --check` and `cargo clippy --workspace --all-targets -- -D warnings` pass.
- [ ] `docs/ARCHITECTURE.md` / `docs/VERIFIED-FACTS.md` updated if behavior or facts changed.
- [ ] New behavior has tests (happy path + failure path).
- [ ] No secrets, no `references/` content, no build artifacts staged.
