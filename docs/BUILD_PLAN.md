# Build plan

Window: **2026-12-14 → 2026-12-29 20:00 UTC** (submission target 18:00 UTC on Dec 29).
All original code is written inside this window. Schedule is deliberately front-loaded
and leaves Dec 28 as a freeze/dry-run day.

Rubric weights: Working product 30 · Innovation 25 · Market fit 25 · Code quality 20.
Every day's exit criteria map back to those.

## Working rules

1. **No guesses.** An API, CLI flag, address, version or protocol rule goes into code
   only after it is checked against `docs/SOURCES.md` / `docs/VERIFIED-FACTS.md`, the
   local reference shelf (`references/docs/`, `references/repos/`), or live tool output
   (`stellar --help`, testnet RPC). New facts get recorded in `VERIFIED-FACTS.md`.
2. **Stuck protocol.** (a) search the local reference shelf and official docs; (b) if
   still unclear, write a throwaway probe and test it (test or testnet spike);
   (c) if a product choice is ambiguous, ask the user with the options and a
   recommendation; (d) never silently pick a behavior.
3. **Build order**: Wasm first (`stellar contract build`), then `cargo test --workspace`
   because vault tests load the compiled receipt Wasm.
4. **Scripts** are Node ESM (`.mjs`) + PowerShell-friendly; no Python, bash-only, jq or
   pnpm. Node scripts work on Windows and Linux CI.
5. Commit at least once per working block with a green build.

## Milestones

### Day 1 — Dec 15: resources, docs, scaffold, testnet spike
- [x] Install/verify toolchain: Rust 1.98.1, `wasm32v1-none`, `stellar-cli 30.0.1`,
      Node 24.20.0.
- [x] Pin reference repos and download official docs (`docs/SOURCES.md`).
- [x] Write `VERIFIED-FACTS.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `PRIOR_ART.md`,
      `BUILD_PLAN.md`, `AGENTS.md`, README skeleton.
- [x] Scaffold workspace (`unqueue-common`, `epoch-receipt`, `redemption-vault`,
      `discount-book`), `package.json`, `.github/workflows/ci.yml`.
- [x] `stellar contract build` produces `epoch_receipt.wasm`,
      `redemption_vault.wasm`, `discount_book.wasm`.
- [x] First unit tests green: common math, receipt SEP-41 + vault-only mint/burn.
- [x] **Testnet spike** (`scripts/spike.mjs`): classic asset with
      `--set-required --set-revocable --set-clawback-enabled` → SAC → trustlines +
      holder authorization → `set_authorized(vault)` → transfer into a contract
      address → read `authorized` → freeze → failed transfer → re-authorize → clawback
      from the contract → balance burned. Record tx hashes in
      `docs/TESTNET-EVIDENCE.md`; mark §9 items in `VERIFIED-FACTS.md`.
- Exit: workspace compiles and builds Wasm; receipt tests pass; spike evidence recorded.

### Day 2 — Dec 16: vault core
- Implement `redemption-vault`: constructor/validation, storage, views, `open_epoch`
  (deploys `epoch-receipt` via Wasm hash), `close_epoch`, `request`,
  `pause`/`unpause`, admin role mutators.
- Unit/integration tests (in `redemption-vault` with `soroban-sdk` testutils):
  - constructor validation; open/close/auto-close; zero-unit epoch settles immediately;
  - request happy path mints 1:1 receipts and moves RWA; cap rejection; cutoff
    rejection; pause rejection; unauthorized-vault rejection; shortfall rejection;
  - deploy receipt determinism and metadata (name/symbol/decimals/epoch/vault).
- Exit: all vault epoch tests green against compiled receipt Wasm.

### Day 3 — Dec 17: NAV, funding, claims
- Implement `attest_nav`, `fund_epoch`, `claim`, `sync_settled`.
- Tests:
  - NAV monotonic, step limit, stale/future timestamps, first attestation rules;
  - funding floor rounding (exact, floor, ceil, gap), payout recorded, RWA moved to
    redemption account, USDC moved in, shortfall/frozen/NAV-stale rejections;
  - claims: exact split, floor dust to last claimer, partial fills across epochs,
    self-burn then claim, 100% self-burn + `sync_settled`, double-claim rejected,
    frozen vault does not block claims.
- Exit: full vault lifecycle green in tests; `scripts/setup.mjs` (testnet deploy of
  mock RWA, mock USDC, vault, book; writes `deployments/testnet.json`).
- First testnet deploy of all three contracts; record addresses/hashes in
  `docs/TESTNET-EVIDENCE.md`.

### Day 4 — Dec 18: harden vault + error paths
- Event coverage tests; auth-tree tests without `mock_all_auths` for `request`,
  `fund_epoch`, `claim` (use `env.mock_auths` where feasible).
- Property/fuzz-style tests (deterministic pseudo-random sequences in Rust tests):
  deposits/claims across random amounts preserve invariants 1–10.
- Clippy `-D warnings`, fmt, docs comments on every public entrypoint.
- Exit: vault suite + properties green; clippy/fmt clean.

### Day 5 — Dec 19: discount book core
- Implement `discount-book`: constructor, `register_receipt`, `post_bid`,
  `cancel_bid`, `fill`, views (`best_bid`, `bids`, `quote`, `book`), events.
- Tests: registration rules, price bounds, escrow accounting, sorted insertion and
  tie-break, partial fills, full fill removal, cancel refund, slippage guard, cap
  guard, zero-output guard, unregistered receipt rejection, unauthorized cancel,
  decimals-mismatch pricing, single-auth fill semantics.
- Exit: book tests green.

### Day 6 — Dec 20: book adversarial + integration
- Adversarial book tests: many-bid ordering, interleaved cancels/fills, filler not
  holding receipts, bid over-remaining cap, stale bid id reuse, `min_usdc_out` edge.
- End-to-end Rust integration test across the three real Wasm contracts + gated
  classic RWA (flags set before authorization) + mock USDC:
  deposit → bid → partial fill → close → NAV → fund → holder claims → LP claims;
  plus freeze/clawback scenario and no-mock auth test.
- Exit: integrated scenario suite green.

### Day 7 — Dec 21: JS client + testnet e2e
- `scripts/lib/*.mjs` (shared SDK helpers, contract clients), `scripts/setup.mjs`,
  `scripts/e2e.mjs`: run the full lifecycle on testnet without mocks, including
  gated asset flags, SAC authorization of the vault, a real fill (single-auth nested
  auth), freeze/clawback shortfall check, and claims. Every step prints an explorer
  link and appends to `docs/TESTNET-EVIDENCE.md`.
- Exit: one command runs the testnet lifecycle from fresh accounts and succeeds.

### Day 8 — Dec 22: adversarial testnet scenarios
- Scripted testnet scenarios for freeze/clawback, stale NAV rejection, underfunding
  rejection, pause semantics, zero-unit epoch, and a second epoch to prove receipts
  are per-epoch and independent.
- Fix any discrepancy between docs/tests and testnet.
- [x] Exit: all scenarios pass on testnet with tx hashes recorded via
      `npm run scenarios`.

### Day 9 — Dec 23: fresh deploy + coverage
- Fresh final deployment (`scripts/setup.mjs --fresh`) to avoid stale testnet state;
  record contract IDs, deployment JSON, and seed tx hashes.
- Coverage check (`cargo llvm-cov` optional, or test-to-invariant matrix in README).
- [x] Exit: final addresses frozen for the demo build; the committed README matrix
      maps all 17 architecture invariants to named tests.

### Day 10 — Dec 24: demo server
- `web/server.mjs`: static server + JSON API for scenarios; server-held keys loaded
  from deployment/env; no wallet required.
- Endpoints: state summary (epochs, NAV, book, balances), scenario runners
  (`normal`, `freeze`, `clawback`, `cap`, `book`), step-by-step tx log with explorer
  links; errors surfaced with decoded contract error names.
- [x] Exit: API runs the happy path on testnet from the browser.

### Day 11 — Dec 25: demo UI
- `web/public/`: single-page dashboard — epoch timeline, receipt balances, NAV
  history, bid book with best bid/depth, scenario buttons, tx feed, disclosures
  (mock issuer agent/fund/USDC).
- Visual polish + mobile sanity; no build step, no external CDN dependency.
- [x] Exit: a judge can click through all scenarios without a wallet or docs.

### Day 12 — Dec 26: demo hardening
- Idempotent/re-runnable scenario runs; friendly error states; loading states;
  request timeouts; rate-limit sanity for public demo; `/healthz`.
- Browser smoke test + `scripts/demo-check.mjs` verifying deployed bytecode hashes
  and state.
- [x] Exit: demo passes `demo-check` and manual browser run.

### Day 13 — Dec 27: README, CI, video
- Finalize README (For judges table: contract IDs, tx hashes, screenshots, test
  commands, disclosures, prior art acknowledgment), docs sync with code.
- CI: cargo fmt/clippy/test (with Wasm build), node tests, JS client unit tests.
- Record 2–3 minute demo video script and record it.
- Exit: README complete, CI green, video recorded.

### Day 14 — Dec 28: fresh-clone dry run + feature freeze
- Clone the repo into a clean temp directory; follow README commands literally on a
  clean shell; fix every gap.
- Verify CI on GitHub; verify links; check no secrets/keys in git history; confirm
  `references/repos` and `references/docs` are not tracked.
- Feature freeze after this day.
- Exit: fresh clone builds and tests green; submission checklist ticked.

### Day 29 — Dec 29: submit
- Re-run final deploy/e2e if anything changed; refresh tx hashes in README/evidence.
- Submit by 18:00 UTC (2 h buffer before 20:00 UTC deadline).
- Exit: submission accepted, repo public, demo live.

## Risk log

| Risk | Likelihood | Mitigation |
|---|---|---|
| SDK 30 API differences from examples | medium | Day-1 scaffold compiles against registry sources + official example; record every resolved API in VERIFIED-FACTS |
| Nested auth for `fill`/`request` fails outside mocks | medium | testnet spike + no-mock auth tests + fallback: holder `approve` + `transfer_from` in `fill` (documented fallback, extra tx) |
| Vault tests need compiled child Wasm | known | CI builds Wasm before `cargo test`; Makefile/npm scripts encode order |
| `stellar contract build` tries to build rlib-only common crate | low | verify with `--print-commands-only`; if it complains, mark common crate as excluded or build packages explicitly |
| Testnet resets/faucet limits | low | fresh deploy script; friendbot retry; demo can be re-seeded |
| Time overrun on demo polish | medium | Rust contracts + e2e complete by Dec 23; demo scope fixed to four scenarios |
