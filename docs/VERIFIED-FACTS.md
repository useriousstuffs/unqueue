# Verified facts

Facts below were checked on **2026-12-15** against local tool output, upstream
repos pinned in [`SOURCES.md`](./SOURCES.md), or official docs saved under
`references/docs/`. Each fact says how it was checked. **Unverified items are
listed separately in §9 and must not be coded as assumptions.**

Legend: ✅ checked directly · 📚 official docs/SEP · 🧪 repo-verified upstream
usage.

## 1. Local toolchain

- ✅ `rustc 1.98.1 (48a229cea 2026-09-01)`, `cargo 1.98.1`, `rustup 1.29.1`.
- ✅ `rustup target add wasm32v1-none` succeeded; installed targets:
  `wasm32-unknown-unknown`, `wasm32v1-none`, `x86_64-pc-windows-msvc`.
- ✅ `stellar 30.0.1` (`stellar-xdr 30.0.0`, `xdr 4f524bb`), installed through
  winget package `Stellar.StellarCLI` 30.0.1 at
  `C:\Program Files (x86)\Stellar CLI\stellar.exe`. Its directory was appended
  to the user PATH on 2026-12-15; existing terminals need a restart or:
  `$env:Path = "C:\Program Files (x86)\Stellar CLI;$env:Path"`.
- ✅ `node v24.20.0`, `npm 11.19.0`, `git 2.55.0.windows.5`. No `pnpm`,
  `python` or `jq`; do not write scripts that require them. Use Node ESM
  (`.mjs`) for helper scripts so Windows and Linux CI behave the same.
- ✅ crates.io current versions: `stellar-cli` 30.0.1 (2026-11-03),
  `soroban-sdk` 30.0.0 (2026-11-24), `soroban-token-sdk` 30.0.0 (2026-11-24).
- ✅ npm current: `@stellar/stellar-sdk` 17.5.0, engine `>=22.12.0`. The
  Guarded Feed reference pins `"@stellar/stellar-sdk": "17.5.0"` and runs
  `.mjs` scripts on Node `>=22`. This repo pins `engines.node: "24.x"` in
  `package.json`/lockfile and CI (and therefore Vercel) to avoid an untested
  Node 26 runtime; Node 24.x still satisfies the SDK engine range.

## 2. Network endpoints (live checks)

- ✅ RPC `https://soroban-testnet.stellar.org` — `getHealth` returned
  `status: "healthy"`, `latestLedger: 6265816`; `getLatestLedger` returned
  `protocolVersion: 30`; `oldestLedger` retention window 120,960 ledgers.
- ✅ Horizon `https://horizon-testnet.stellar.org` — root returned
  `horizon_version: 30.0.1-6f7cff39...`, `core_version: stellar-core 30.0.0`,
  `network_passphrase: "Test SDF Network ; September 2015"`. (The root
  response did not expose a `protocol_version` field; use RPC
  `getLatestLedger.protocolVersion` for the protocol version.)
- ✅ Friendbot: a bare GET to `https://friendbot.stellar.org` returns HTTP 400;
  it expects `?addr=<G...>`. The JS SDK 17.x documents
  `server.fundAddress(address)` which calls Friendbot and verifies the funding
  transaction. Guarded Feed's scripts fund with
  `fetch("https://friendbot.stellar.org?addr=" + publicKey)` and check `ok`.
- ✅ Network passphrase: `Test SDF Network ; September 2015`
  (`Networks.TESTNET` in the JS SDK).

## 3. Classic asset access controls and the SAC

From `references/docs/stellar-docs-control-asset-access.md` and
`references/docs/stellar-docs-stellar-asset-contract.md` (both 📚):

- Issuer account flags live on the **issuing account** via `set_options`:
  - `AUTH_REQUIRED_FLAG` `0x1` — issuer must approve before an account can hold
    the asset.
  - `AUTH_REVOCABLE_FLAG` `0x2` — issuer can freeze by revoking authorization.
  - `AUTH_CLAWBACK_ENABLED_FLAG` `0x8` — subsequent trustlines have clawback
    enabled; requires revocable. For a contract balance, clawback is enabled
    only if this flag was set when the balance was created.
  - `AUTH_IMMUTABLE_FLAG` `0x4` — not used.
- Issuer approval for classic accounts is the `SetTrustLineFlags` operation.
  The CLI command is
  `stellar tx new set-trustline-flags --trustor <G...> --asset CODE:ISSUER --set-authorize`
  (or `--clear-authorize` to freeze).
- For `Address::Contract` (📚 SAC doc):
  - Balance and authorization state are stored in contract storage, 128-bit
    balance; no classic trustline is needed.
  - A balance is created when the contract is on the receiving end of a
    successful transfer, **or when the admin sets the authorization state**.
  - With `AUTH_REQUIRED` on the issuer, a contract must be explicitly authorized
    with `set_authorized` before it can receive a balance.
  - Revoking requires `AUTH_REVOCABLE`; clawback from a contract balance is
    allowed only if `AUTH_CLAWBACK_ENABLED` was set when that balance was
    created.
- SAC interface (📚 `StellarAssetInterface` in SDK docs / SAC doc):
  - `authorized(env, id: Address) -> bool` — "Returns true if `id` is
    authorized to use its balance." No auth required (getter).
  - `set_authorized(env, id: Address, authorize: bool)` — admin only; emits
    `set_authorized` event.
  - `clawback(env, from: Address, amount: i128)` — admin only, burns amount.
  - `mint(to, amount)`, `burn(from, amount)`, `burn_from(spender, from, amount)`,
    `transfer(from, to: MuxedAddress, amount)`, `transfer_from(spender, from, to, amount)`,
    `approve(from, spender, amount, live_until_ledger)`, `balance(id)`,
    `decimals()`, `name()`, `symbol()`, `trust(addr)`.
  - `trust(addr)` is a no-op for C-addresses; for G-addresses it creates a
    trustline when authorized by `addr` (CAP-73, Protocol 26+).
- ✅ CLI flag names from `stellar tx new set-options --help` (30.0.1):
  `--set-required`, `--set-revocable`, `--set-clawback-enabled`,
  `--set-immutable`, `--clear-required`, `--clear-revocable`,
  `--clear-immutable`, `--clear-clawback-enabled`.
- ✅ CLI flag names from `stellar tx new set-trustline-flags --help` (30.0.1):
  `--trustor <TRUSTOR> --asset <ASSET> [--set-authorize | --set-authorize-to-maintain-liabilities | --set-trustline-clawback-enabled | --clear-authorize | ...]`.
- 🧪 Leontief's setup script uses the same live flow:
  `stellar tx new set-options --set-required --set-revocable`,
  `stellar contract asset deploy --asset LEOD:<issuer>`,
  `stellar tx new change-trust --line ...`, and
  `stellar contract invoke --id <SAC> --source <issuer> -- set_authorized --id <VAULT> --authorize true`.
- ✅ CLI 30.0.1: `--fee` is deprecated in favour of `--inclusion-fee`;
  `contract invoke --is-view` is deprecated in favour of `--send=no`.
  `contract invoke` defaults to `--send=default` (sends if simulation has
  ledger writes/events/auth, otherwise returns simulation result).

## 4. Protocol 30 / CAP-88 and SDK 30

- 📚 CAP-88 (`cap-0088.md`): ledger headers get millisecond `closeTimeMs`, but
  **Soroban ledger timestamp (`ledger_timestamp` host function) returns the
  whole-second `closeTime`**. Consecutive ledgers may observe the same
  timestamp. Do not assume one ledger = one second; use seconds explicitly.
  `env.ledger().timestamp()` is therefore a whole-second Unix timestamp
  (`u64`), matching `Date.now() / 1000` from JS (floor).
- 📚 SDK 30 migration guide (`_migrating`, docs.rs):
  - Contracts using `soroban-sdk` v30 must be built with `stellar contract build`
    from `stellar-cli` v30.0.0 or newer.
  - `DeployerWithAddress::deploy_contract(executable, args)` and
    `Deployer::update_current_contract(executable)` replace `deploy_v2` /
    `update_current_contract_wasm`; `executable` is
    `ContractExecutable::Wasm(hash)` or `ExternalRef`.
  - `MuxedAddress` in `TokenInterface::transfer` may now be a contract address
    with an id (CAP-84 W-addresses). `MuxedAddress::address()` returns the
    underlying `Address`; `MuxedAddress::id()` returns `Option<u64>`.
  - `#[contractevent]` events with map data omit void fields unless
    `sparse = false`.
  - Spec shaking is always on; `export = ...` arguments were removed in SDK 28.
- 📚 SEP-41 v0.5.2 (`sep-0041.md`) interface implemented by the official
  `soroban-examples/token` example with `soroban-token-sdk` 30.0.0:
  `allowance`, `approve(from, spender, amount, live_until_ledger)`,
  `balance`, `transfer(from, to: MuxedAddress, amount)`,
  `transfer_from(spender, from, to, amount)`, `burn(from, amount)`,
  `burn_from(spender, from, amount)`, `decimals`, `name`, `symbol`.
  Events: `approve`, `transfer`, `burn`, `mint`, `clawback`.
- 🧪 Official `soroban-examples/token` uses `soroban-token-sdk::events::*`
  (`Transfer { from, to, to_muxed_id, amount }`, `MintWithAmountOnly { to, amount }`,
  `Burn { from, amount }`, `Approve { from, spender, amount, live_until_ledger }`)
  and `soroban_token_sdk::{metadata::TokenMetadata, TokenUtils}` for metadata.
  It stores metadata/admin in instance storage, balances in persistent storage
  with TTL bumps, and allowances in temporary storage.

## 5. Rust/Soroban patterns verified in upstream code

- 🧪 Workspace layout: root `Cargo.toml` with
  `[workspace.dependencies] soroban-sdk = "30"`, members `contracts/*`;
  contract crate `crate-type = ["cdylib", "rlib"]`, `doctest = false`,
  `soroban-sdk` normal dependency and `soroban-sdk = { workspace = true, features = ["testutils"] }`
  dev-dependency. Release profile:
  `opt-level="z", overflow-checks=true, debug=0, strip="symbols", debug-assertions=false, panic="abort", codegen-units=1, lto=true`
  (guarded-feed, soroban-examples/token).
- 🧪 Tests register contracts through `Env::register(Contract, args)` and call
  generated `*Client` methods; testutils `Address::generate(&env)`,
  `e.register_stellar_asset_contract_v2(issuer)` returns a SAC wrapper with
  `.address()`, `.issuer().set_flag(...)`, and
  `StellarAssetClient::set_authorized(&addr, &bool)` / `mint(&to, &amount)`
  (Leontief tests, Alloy tests, official token example).
- 🧪 Deploying a token contract per batch from the vault (Octarine): the test
  includes the compiled child wasm with
  `include_bytes!("../../../target/wasm32v1-none/release/claim_token.wasm")`,
  uploads via `env.deployer().upload_contract_wasm(WASM)`, and stores the hash;
  **build Wasm before `cargo test`** (`stellar contract build` then
  `cargo test`). Octarine's `Makefile` and Leontief's `justfile`/CI both do
  this. We follow the same rule for our vault tests that deploy receipt wasm.
- 🧪 TTL: `extend_ttl(threshold, extend_to)` extends an entry only if its
  current TTL is below `threshold`, up to `extend_to`; instance
  `extend_ttl(threshold, extend_to)` extends the whole instance (and instance
  code). Guarded Feed uses `TTL_THRESHOLD = 17_280` (about one day of 5 s
  ledgers) and `TTL_EXTEND = 518_400` (about 30 days); token example uses
  `DAY_IN_LEDGERS = 17_280`, instance 7 days, balances 30 days.
- 🧪 `#[contractevent]` structs with `#[topic]` fields publish via
  `.publish(&e)`; tests can inspect `env.events().all()`.
- 🧪 JS SDK 17.5 patterns (Guarded Feed scripts):
  - `contract.Client.from({ contractId, rpcUrl, networkPassphrase, publicKey, ...contract.basicNodeSigner(keypair, passphrase) })`;
  - calling a client method returns an assembled transaction; `await assembled.signAndSend()` returns `{ result, getTransactionResponse }` and the hash is `done.getTransactionResponse?.txHash`;
  - `new rpc.Server(url).getLatestLedger()` returns `{ sequence }`;
  - `Keypair.random()`, `Horizon.Server`, `TransactionBuilder`, `Operation.changeTrust`, `Asset`, `Networks.TESTNET`.
- 📚 JS SDK 17.x helpers documented in `tools__sdks__js-sdk-helpers.md`:
  `server.fundAddress(address)`, `server.queryContract(contractId, method, args)`,
  `server.getAssetBalance(address, asset)`, `server.pollTransaction(hash, opts)`,
  `Soroban.formatTokenAmount/parseTokenAmount`, `contract.Client.from(options)`,
  `contract.Client.invoke(client, name, args, options)` (added 17.5.0).

## 6. CLI cookbook facts

- 📚 `stellar contract asset deploy --asset CODE:ISSUER --alias <name>` deploys
  the asset's SAC; the issuer is the initial admin; anyone can deploy it.
- 📚 `stellar contract build` builds all workspace packages with
  `crate-type = ["cdylib"]` for wasm (default target `wasm32v1-none`), release
  profile, optimizes by default; `--package <name>`, `--out-dir <dir>`,
  `--locked` exist.
- 📚 `stellar contract invoke --id <ID> --source <identity> --network testnet --send=yes -- <fn> --arg value`:
  `u128`/`i128` take bare numeric literals; `bool` takes `true`/`false`;
  `Address` accepts an identity alias or strkey; optional args may be omitted;
  structs take JSON; enums with payloads take `{"Variant": ...}` JSON.
- 📚 `stellar contract deploy --wasm <path> --source <identity> --network testnet -- --arg value`
  runs the constructor (`__constructor`).
- 📚 `stellar keys generate <name> [--network testnet --fund]`,
  `stellar keys address <name>`, `stellar keys show <name>`;
  `stellar network ls` shows `local`, `futurenet`, `mainnet`, `testnet`.

## 7. Competitive / prior-art facts (repo-verified)

- 🧪 Octarine Settlement (`stellar-rfq`) already has:
  `contracts/redemption_vault` ("Batched RWA redemption with a tradeable claim
  token per batch, AUTO through verified calls or MANUAL through an operator"),
  `contracts/claim_token` (SEP-41, one per batch, optional holder gate),
  `contracts/redemption_account`, `contracts/call_verifier`, timelocked
  governance, optional `Settings.gate`, `strike_at_send`, oracle NAV floor,
  manual/AUTO modes, fee up to 20%. Its docs list testnet demo transactions for
  a tTBILL vault paying Circle USDC. It does **not** mention a discount bid
  book, issuer `authorized(vault)` gating, or freeze/clawback shortfall
  accounting. **Our code must not copy it; our README must acknowledge it.**
- 🧪 Strata vault kit: request→priced→claimed async vault, non-transferable
  claims, NAV oracle, identity/compliance contracts, operator-funded
  redemptions, timelocks, extensive threat model/tests. Not a gated classic
  asset permissionless exit market.
- 🧪 Leontief: gated SEP-8 asset (auth-required + revocable), vault → `ld-share`
  wrapper, fail-closed oracle adapter, Blend pool with whitelisted liquidators.
  Gates liquidators instead of opening an exit market.
- 🧪 Alloy: fund of RWAs, clawback-safe unit accounting, frozen-leg skipping,
  NAV via RedStone/Reflector. A fund product, not an exit rail for other
  issuers' gated assets.
- 🧪 Guarded Feed: Full Orbit project started 2026-12-14; judge-facing README
  layout, one-click testnet demo with server-funded accounts, 12 contract tests,
  CI. Useful presentation benchmark.

## 8. Product / protocol invariants we can rely on

- Classic asset amounts are 7-decimal integers; SAC `decimals()` for classic
  assets returns 7. Unqueue's receipt token uses the RWA's decimals and the book
  scales prices by both tokens' decimals, so a non-7-decimal SEP-41 settlement
  token still works mathematically. (Mock RWA and mock USDC are both classic
  assets, 7 decimals.)
- Soroban transactions are atomic: if any cross-contract call traps, all state
  changes and transfers in that invocation revert.
- `Address::Contract` authorization for a classic asset is readable by the
  token contract itself through the SAC's `authorized(id)` getter.
- ✅ Testnet spike on 2026-12-15 verified the complete gated-asset control path:
  the issuer flags were set, a holder transferred mock `UNQRWA` into the vault,
  `authorized(vault)` read `true`, freezing the vault made `authorized(vault)`
  read `false`, and the vault's real `fund_epoch` outgoing transfer failed while
  frozen. Re-authorization then allowed clawback from the contract balance. See
  `docs/TESTNET-EVIDENCE.md` spike transactions `78514db8...`, `98b4b880...`
  and `882429fa...`.
- ✅ The testnet e2e used real signatures (not `mock_all_auths`) for holder
  `request`, LP `post_bid`, holder `fill`, and vault `fund_epoch`; the nested
  receipt/token authorization paths succeeded. Evidence is in the E2E section
  of `docs/TESTNET-EVIDENCE.md`.
- ✅ `open_epoch` live-deployed receipt Wasm through the vault's deterministic
  `env.deployer().with_current_contract(...).deploy_contract(...)` path; the
  resulting receipt address and lifecycle transaction are recorded in the E2E
  evidence. Setup also confirmed Stellar CLI friendbot funding for all demo
  identities.
- ✅ Testnet adversarial scenarios passed on 2026-12-15: pause rejected opening
  (`#12`), stale NAV rejected funding (`#16`), clawback-induced RWA shortfall
  rejected opening (`#13`), frozen-vault funding rejected (`#14`), a zero-unit
  epoch settled immediately, and a following non-empty epoch used a distinct
  receipt and settled independently. Full transaction evidence is in the
  `Adversarial scenarios` section of `docs/TESTNET-EVIDENCE.md`.

## 9. Remaining verification items

This is intentionally **not** in code yet. It remains a documentation-only
follow-up because setup currently uses verified CLI flags rather than the JS SDK.

1. Confirm exact JS SDK 17.5.0 constant names for issuer flags if setup ever
   moves from CLI to SDK (`AuthRequiredFlag`, `AuthRevocableFlag`,
   `AuthClawbackEnabledFlag` — last one unverified).

## 10. Style rules derived from the above

- Never call `env.ledger().timestamp()` expecting milliseconds; it is whole
  seconds by CAP-88.
- Never assume a ledger is one second; use timestamps or ledger sequence
  explicitly (allowance expiry uses ledger sequence per SEP-41).
- Use `stellar contract build` (not plain `cargo build`) before deploying or
  before tests that include child wasm. CI installs `stellar-cli` v30.0.1.
- Use checked arithmetic with explicit rounding helpers; document rounding
  direction in `ARCHITECTURE.md`.
- Do not introduce Python, bash-only, `jq` or `pnpm` requirements. Node `.mjs`
  + PowerShell-compatible scripts (or cross-platform Node scripts) only.

## 11. Demo frontend facts (checked 2026-12-16)

- `web/public/` is plain HTML, CSS, and browser ES module JS with no build step, no
  runtime UI dependency, and no CDN requests. Fonts (Big Shoulders Display, Archivo,
  DM Mono; SIL OFL 1.1) are self-hosted under `web/public/fonts/` with their OFL
  license texts alongside them.
- `web/server.mjs` maps static extensions explicitly: `.woff2` → `font/woff2`,
  `.svg` → `image/svg+xml`, `.html/.css/.js` with UTF-8 charsets; sends
  `x-content-type-options: nosniff`; serves `fonts/` with `public, max-age=86400`
  and other static files with `no-cache`. Live check: `GET
  /fonts/archivo-latin.woff2` → `200 font/woff2 public, max-age=86400`.
- Headless Chromium (CDP device emulation) at 360, 390, 768, 1024, 1280 and 1440 px:
  `window.innerWidth === document.documentElement.scrollWidth` at every width (no
  horizontal page overflow), all four font faces load, no console errors on load, and
  NAV x-axis labels render without overlap (narrow widths drop middle labels and keep
  first/last).
- Interaction checks in headless Chromium: refresh button enters `SYNCING`, calls
  `/api/state` and returns to `LIVE`; copy buttons write the address and show the
  clipboard toast on `localhost`; top-nav links smooth-scroll and the scroll spy marks
  the matching section active; a scenario without write secrets renders the stopped
  panel with the server error and re-enables buttons; a synthetic completed run
  renders all lifecycle stages, confirmed/expected-rejection feed rows, explorer links,
  completion badge and success toast, then scrolls to the evidence log.

## 12. Demo API and live scenario facts (checked 2026-12-16)

- The demo engine lives in `web/demo-core.mjs`, the shared HTTP dispatcher in
  `web/demo-api.mjs`, the local server adapter in `web/server.mjs`, and the Vercel
  function adapter in `api/demo.mjs`. The local server reads public deployment metadata
  from `deployments/<name>.json` if present, otherwise from the committed
  `config/testnet.mjs`.
- `web/server.mjs` serves state reads (`GET /api/state`) without signing keys using only
  public deployment metadata. Scenario writes (`POST /api/scenario/<name>` for
  `normal`, `freeze`, `clawback`, `cap`, `book`) preflight only the roles that scenario
  signs with: `normal`/`book` need `admin`, `agent`, `holder`, `lp`; `freeze` needs
  `agent`, `rwaIssuer`, `holder`; `clawback` needs `agent`, `holder`, `rwaIssuer`; `cap`
  needs `agent`, `holder`. `DEMO_USDC_ISSUER_SECRET` is not read by scenario
  preflight or writes (setup uses Stellar CLI identities), but `.env.example` and the
  Vercel instructions include all six
  `DEMO_*_SECRET` names. A missing role key fails the write with HTTP 500 and
  `missing DEMO_<ROLE>_SECRET for write scenarios`; an unparseable key fails with
  `invalid DEMO_<ROLE>_SECRET for write scenarios`.
- Runs are serialized with a per-client cooldown (`DEMO_SCENARIO_COOLDOWN_MS`,
  default 10 s) and timeout (`DEMO_SCENARIO_TIMEOUT_MS`, default 180 s). The local
  server appends a `### Demo API <ISO timestamp> — <name>` section with every step and
  explorer link to `docs/TESTNET-EVIDENCE.md`; the Vercel handler returns the run in the
  response but does not append (read-only hosted filesystem).
- All five scenarios passed live against the 2026-12-15 deployment on 2026-12-16:
  `normal` 10 steps, `freeze` 6 steps (expected `RwaNotAuthorized #14`), `clawback`
  7 steps (expected `RwaShortfall #13`), `cap` 4 steps (expected `CapExceeded #11`),
  `book` 6 steps (leaves one active escrowed bid).
- One `freeze` attempt failed transiently at `Request after re-authorization` with an
  SDK `TransactionError` (`Cannot read properties of undefined (reading 'type')`);
  an immediate retry passed all 6 steps. Not yet root-caused.

## 13. Vercel deployment facts (checked 2026-12-16)

From official Vercel docs and the `vercel.json` schema (listed in `SOURCES.md` §8),
plus local checks of the committed config and handler:

- 📚 `vercel.json` accepts `"framework": null` (selects the "Other" preset, no
  framework detection), `"buildCommand": ""` (skips the build step),
  `"outputDirectory": "web/public"`, `"fluid": true`, and
  `"functions": { "api/demo.mjs": { "maxDuration": 200 } }` (integer seconds, within
  the Hobby 300 s maximum).
- 📚 `.mjs` is supported for Vercel Node.js function entry points using native ES
  modules; the Web Standard handler shape is `export default { fetch(request) { ... } }`
  returning a `Response`.
- 📚 `package.json` `engines.node: "24.x"` selects the latest Node 24.x release on
  Vercel. Node 26's built-in `fetch` negotiates HTTP/2 and returns an empty
  `response.statusText`; pinning 24.x avoids relying on that behavior/untested runtime.
- 📚 Same-application rewrites can pass named path parameters and fixed query values in
  the destination. The committed rewrites map `/api/state`, `/api/scenario/:name`, and
  `/healthz` to `/api/demo?...` query keys (`__route`, `__scenario`); `api/demo.mjs`
  reads them back and also accepts direct paths.
- 📚 Vercel Functions have a read-only filesystem with writable `/tmp` scratch space,
  per instance and non-persistent. Accordingly hosted runs return evidence in the JSON
  response without appending `docs/TESTNET-EVIDENCE.md`.
- 📚 Request headers include `x-real-ip` and `x-vercel-forwarded-for` (both described as
  the visitor IP; `x-vercel-forwarded-for` is not overwritten by an upstream proxy),
  with `x-forwarded-for` as fallback. `api/demo.mjs` uses that order for the per-client
  cooldown key.
- ✅ Committed `config/testnet.mjs` contains only public testnet fields (`network`,
  `rpcUrl`, `deployment`, `assets`, `contracts`, `accounts`) and matches
  `deployments/testnet.json` when present; no identity secrets, secret keys, or
  transaction records are committed.
- ✅ `node --test` covers shared API dispatch (routing, JSON headers, cooldown 429,
  unknown scenario 404, preflight failure without consuming cooldown, error status and
  details), engine preflight/role mapping/formatting, `vercel.json` assertions,
  config-publicness, local deployment parity, and the Vercel handler's health and
  missing-secret behavior.
- ✅ Hosted deployment verified live on 2026-12-16 at
  <https://unqueue-one.vercel.app/>: `GET /` returns 200 HTML with `Server: Vercel`,
  `/app.js` and `/styles.css` return 200, the browser console has no errors, and the UI
  renders live `/api/state` data. `GET /healthz` returns 200
  `{"ok":true,"network":"testnet","deployment":"testnet"}`; `GET /api/state` returns 200
  with `cache-control: no-store`, vault/book addresses matching `config/testnet.mjs`,
  `nextEpochId` 16, `openEpochId` null, `paused` false, and `lastRun` null.
  `GET /api/scenario/unknown` returns 404.
- ⚠️ Hosted write scenarios were not executed: at check time all six
  `secretsConfigured` flags were false. `POST /api/scenario/cap` failed fast with 500
  `{"error":"missing DEMO_AGENT_SECRET for write scenarios","details":null}`, matching
  the tested preflight behavior without consuming cooldown. The Vercel project needs
  the six `DEMO_*_SECRET` environment variables (followed by a redeploy) before hosted
  writes can run.

## 14. Hosted guided sandbox (checked 2026-12-17)

Entry points: `web/sandbox-core.mjs` (state machine, step definitions, token codec),
`web/sandbox-chain.mjs` (testnet adapter), `web/public/sandbox.js` (UI) and
`web/public/sandbox-keys.js` (browser key generation). Facts below were checked
against the pinned SDK, Node 24 WebCrypto and live testnet runs.

### 14.1 SDK and browser primitives

- ✅ `@stellar/stellar-sdk` 17.5.0: `contract.Client.deploy(args, { rpcUrl,
  networkPassphrase, publicKey, ...contract.basicNodeSigner(signer, passphrase),
  wasmHash, format: 'hex', timeoutInSeconds: 45 })` returns a deploy transaction;
  `signAndSend()` exposes `result.options.contractId`, and status/hash are
  `getTransactionResponse.status === 'SUCCESS'` /
  `getTransactionResponse.txHash`.
- ✅ Fresh vault and book contracts were deployed per session from the committed
  Wasm hashes in `config/testnet.mjs` (`vaultWasm`, `bookWasm`) with no local build.
  Constructor arguments are `{ config }` for the vault and `{ usdc, registrar }` for
  the book; the SDK maps camelCase fields to the contracts' snake_case names.
- ✅ Classic setup uses Horizon: `loadAccount`, `TransactionBuilder` with
  `fee: '100000'` and `setTimeout(60)`, `Operation.changeTrust` (holder UNQRWA +
  UNQUSD, LP UNQUSD), and `Operation.setTrustLineFlags`. Friendbot funding uses
  `rpc.Server.fundAddress(account)` and returns a transaction hash.
- ✅ Node 24.20.0 and Chromium both generate Ed25519 keypairs with WebCrypto; the
  browser-produced `S...` secret is accepted by `Keypair.fromSecret`. StrKey
  encoding is version byte `0x90` (secret) or `0x30` (public) + 32 raw bytes +
  CRC16-XModem checksum, base32 without padding. `node --test` verifies the
  checksum and rejects a one-character corruption.
- ✅ SDK `HostError: Error(Contract, #N)` decodes through the stable tables in
  `sandbox-core.mjs`; for example book `#11` is `Slippage` and vault `#7` is
  `EpochStillOpen`.

### 14.2 Session token

- ✅ Format: `<base64url(payload)>.<base64url(HMAC-SHA256)>`. The HMAC key is
  `SHA-256("unqueue-sandbox-token-v1\n" + DEMO_ADMIN_SECRET + "\n" +
  DEMO_AGENT_SECRET)`; no new environment variable is required.
- ✅ Payload fields are exactly `v, vault, book, holder, lp, iat, exp`. The
  session's holder/LP secrets are absent; a unit test asserts that neither the
  serialized token nor the create-session response contains either secret.
- ✅ Verification uses `timingSafeEqual`. A modified payload, modified signature,
  empty token, or token signed with another admin/agent pair is rejected; a valid
  token past `exp` returns 410.
- ✅ A garbage token on `GET /api/sandbox/state` returns 401 `invalid sandbox
  token`; no token returns the meta document instead.

### 14.3 Local UI run (2026-12-17)

- ✅ Started `PORT=8091 node web/server.mjs` with the six `DEMO_*_SECRET` values
  loaded from the local Stellar CLI identities (values never printed). Startup
  logged `scenario secrets configured: 6/6; sandbox secrets configured: 4/4`, and
  `GET /api/sandbox/state` returned `ready: true`, ten steps, `cutoffSeconds: 45`,
  `ttlSeconds: 1800` and the explorer base URL.
- ✅ Chromium (headless, DevTools protocol) started a fresh sandbox and clicked the
  real `data-sandbox-step` buttons in order. Provisioning produced four session rows
  (two accounts, two contracts) with explorer links; every step advanced the progress
  counter by one (1/10 → 10/10) and added exactly one transaction row.
- ✅ Observed balances after each step: after deposit holder UNQRWA 0.00, receipts
  10.00, vault UNQRWA 10.00; after post-bid LP UNQUSD 9.10, book escrow 0.90; after
  fill holder receipts 9.00, holder UNQUSD 0.90, LP receipts 1.00, book 0.00; after
  fund vault UNQUSD 10.00; after holder claim holder UNQUSD 9.90, vault UNQUSD 1.00;
  after LP claim holder 9.90 / LP 10.10 / receipts 0 / vault 0 / book 0.
- ✅ Final UI state: progress 10/10, status `Sandbox complete — epoch settled`,
  outcome badge `Settled`, epoch status `Settled`, 24 transaction rows (14 setup +
  10 steps) and four session links. Every transaction link matched
  `https://stellar.expert/explorer/testnet/tx/<64 hex>`; the four session links
  matched `account/...` or `contract/...`. No console errors and no step error notes.
- ✅ The deposit window is 45 s. When the first five steps consume the countdown,
  `close-epoch` is already enabled when it is reached; `deriveStepStates` still
  reports `waiting` with `waitUntil` before the cutoff (unit-tested), and the
  server-side waiting response is verified in §14.4.
- ✅ Reloading the page with the saved record restored the same session from
  `localStorage` and re-read the on-chain snapshot; a settled 10/10 session restored
  as Complete without sending a transaction.

### 14.4 API behavior (live, 2026-12-17)

The ordering tests used a second local instance of the same server with
`DEMO_SANDBOX_CUTOFF_SECONDS=180` and a 5 s session cooldown, so the pre-cutoff
`close-epoch` and the session-validation requests could be exercised deterministically.
The default `cutoffSeconds: 45` and `ttlSeconds: 1800` were read from the 8091
instance, and the UI run in §14.3 used the 45 s default.

- ✅ `GET /api/sandbox/state` → 200 meta with `ready`, four `secrets` statuses, ten
  `steps`, fixed `amounts` (including the expected final base units),
  `cutoffSeconds: 45`, `ttlSeconds: 1800` and `explorer`.
- ✅ `POST /api/sandbox/step/unknown` → 404 `unknown sandbox step 'unknown'`.
- ✅ `POST /api/sandbox/step/fill` without a token → 401 `missing sandbox token`.
- ✅ Out-of-order `POST /api/sandbox/step/deposit` with the correct holder secret →
  409, `details.status: "locked"`, `details.previousStep: "open-epoch"`.
- ✅ A different throwaway holder secret → 403 `holderSecret does not match this
  sandbox session`.
- ✅ Re-running `open-epoch` → 409 `Open epoch is already complete`,
  `details.status: "done"`.
- ✅ `close-epoch` after fill but before the cutoff → 409 `Close epoch is waiting
  for the epoch cutoff`, `details.status: "waiting"`, `details.retryAfterMs > 0`,
  and a positive `retry-after` response header.
- ✅ `POST /api/sandbox/session` without `holderSecret` → 400 `holderSecret is
  required`; with `holderSecret` but no `lpSecret` → 400 `lpSecret is required`.
  Validation happens before any chain call.
- ✅ The session endpoint is rate-limited per client (`DEMO_SANDBOX_COOLDOWN_MS`,
  default 60 s) and returns 429 with `retry-after`; validation errors on that route
  still consume the cooldown, matching the existing scenario behavior.

### 14.5 Hosted deployment (checked 2026-12-17)

- ✅ The push to `main` deployed automatically. `GET /` returns 200 HTML containing
  the sandbox section and `/sandbox.js`; `GET /sandbox.js` and `GET /sandbox-keys.js`
  return 200; `GET /api/sandbox/state` returns 200 meta with ten steps,
  `cutoffSeconds: 45`, `ttlSeconds: 1800`, `amounts.decimals: 7` and the explorer URL.
- ✅ With the six `DEMO_*_SECRET` variables configured in Vercel and the project
  redeployed, `GET /api/sandbox/state` returns `ready:true`; `admin`, `agent`,
  `rwaIssuer` and `usdcIssuer` all report `valid`.
- ✅ A full hosted session at <https://unqueue-one.vercel.app/> completed 10/10:
  holder UNQRWA 0 / UNQUSD 9.90 / receipts 0, LP UNQUSD 10.10 / receipts 0, vault
  and book 0, epoch `Settled`. Hosted `close-epoch` first returned 409 `waiting`
  with a 22 s `retry-after`, then succeeded on retry, exercising the production
  path. The session contracts, accounts and ten step hashes are recorded in
  `TESTNET-EVIDENCE.md`.
