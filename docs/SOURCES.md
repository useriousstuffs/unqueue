# Sources

Everything Unqueue relies on is listed here. **Verified on 2026-12-15.** Local
copies live under `references/` and are gitignored; canonical URLs are the source
of truth. If you add a dependency, an SDK call, a CLI flag or a protocol fact,
add or update its entry here and the matching fact in
[`VERIFIED-FACTS.md`](./VERIFIED-FACTS.md).

## 1. Toolchain and SDK versions (crates.io / npm / winget, checked 2026-12-15)

| Component | Version used | Where verified | Notes |
|---|---|---|---|
| Rust | 1.98.1 (2026-09-01) | `rustc --version`, `cargo --version` | `rustup` 1.29.1; target `wasm32v1-none` added 2026-12-15 |
| Stellar CLI | 30.0.1 (2026-11-03) | `winget show --id Stellar.StellarCLI`; `stellar --version`; crates.io `stellar-cli` | Installed from `Stellar.StellarCLI`; binary at `C:\Program Files (x86)\Stellar CLI\stellar.exe`; added to user PATH |
| `stellar-xdr` (bundled) | 30.0.0 | `stellar --version` output | — |
| `soroban-sdk` | 30.0.0 (2026-11-24) | crates.io API; `references/repos/soroban-examples/token/Cargo.toml` | **Must** be built with `stellar contract build` from CLI >= 30.0.0 |
| `soroban-token-sdk` | 30.0.0 (2026-11-24) | crates.io API; `references/repos/soroban-examples/token/Cargo.lock` | SEP-41 metadata + event helpers used by the official token example |
| `@stellar/stellar-sdk` | 17.5.0 | npm registry `latest`; `references/repos/stellar-guarded-feed/package.json` | Node engine `>=22.12.0`; local Node is v24.20.0, npm 11.19.0 |
| Node.js | v24.20.0 (npm 11.19.0) | local audit | No pnpm / Python / jq assumed; scripts are Node ESM |

### Installation commands

```powershell
rustup target add wasm32v1-none
winget install --id Stellar.StellarCLI --exact --accept-package-agreements --accept-source-agreements
# New shells pick up PATH; in an existing shell:
$env:Path = "C:\Program Files (x86)\Stellar CLI;$env:Path"
stellar --version   # stellar 30.0.1 / stellar-xdr 30.0.0
```

Sources: <https://developers.stellar.org/docs/tools/cli/install-cli.md> (local:
`references/docs/tools__cli__install-cli.md`), <https://github.com/stellar/stellar-cli>.

## 2. Official documentation snapshots (`references/docs/`)

| Local file | Canonical URL | Used for |
|---|---|---|
| `stellar-docs-control-asset-access.md` | <https://developers.stellar.org/docs/tokens/control-asset-access.md> | AUTH_REQUIRED / AUTH_REVOCABLE / AUTH_CLAWBACK_ENABLED / AUTH_IMMUTABLE semantics, `set_options`, `set_trust_line_flags` |
| `stellar-docs-stellar-asset-contract.md` | <https://developers.stellar.org/docs/tokens/stellar-asset-contract.md> | SAC vs classic accounts, contract balances, authorization, `authorized`/`set_authorized`/`clawback`/`trust`, CAP-67/73/84 notes, full `StellarAssetInterface` |
| `stellar-docs-token-interface.md` | <https://developers.stellar.org/docs/tokens/token-interface.md> | SEP-41 vs SAC events, token design |
| `sep-0041.md` | <https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0041.md> (raw) | SEP-41 v0.5.2 interface + event formats |
| `cap-0088.md` | <https://github.com/stellar/stellar-protocol/blob/master/core/cap-0088.md> (raw) | Protocol 30 ms close times; **Soroban `ledger_timestamp` stays whole seconds** |
| `cap-0084.md` | <https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md> (raw) | W-address muxed contract addresses; `MuxedAddress` rules |
| `stellar-docs-clawbacks.md` | <https://developers.stellar.org/docs/build/guides/transactions/clawbacks.md> | Clawback mechanics |
| `stellar-docs-issue-asset.md` | <https://developers.stellar.org/docs/tokens/how-to-issue-an-asset.md> | Classic asset issuance walkthrough |
| `tools__cli__cookbook__asset-management.md` | <https://developers.stellar.org/docs/tools/cli/cookbook/asset-management.md> | CLI asset issuance, SAC deploy, mint, freeze (`set_authorized`), clawback |
| `tools__cli__cookbook__deploy-stellar-asset-contract.md` | <https://developers.stellar.org/docs/tools/cli/cookbook/deploy-stellar-asset-contract.md> | `stellar contract asset deploy` |
| `tools__cli__cookbook__contract-invoke-arguments.md` | <https://developers.stellar.org/docs/tools/cli/cookbook/contract-invoke-arguments.md> | CLI argument encoding (integers, bools, addresses, structs, `Option`) |
| `tools__cli__cookbook__deploy-contract.md` | <https://developers.stellar.org/docs/tools/cli/cookbook/deploy-contract.md> | `stellar contract deploy` from wasm / wasm hash |
| `tools__cli__install-cli.md` | <https://developers.stellar.org/docs/tools/cli/install-cli.md> | CLI installation |
| `tools__sdks__js-sdk-helpers.md` | <https://developers.stellar.org/docs/tools/sdks/js-sdk-helpers.md> | JS SDK 17.x helpers: `contract.Client.from`, `basicNodeSigner`, `sendTransaction` polling, `server.getAssetBalance`, etc. |
| `tools__sdks__contract-sdks.md` | <https://developers.stellar.org/docs/tools/sdks/contract-sdks.md> | Contract SDK options |
| `tokens__anatomy-of-an-asset.md` | <https://developers.stellar.org/docs/tokens/anatomy-of-an-asset.md> | Classic asset vs SAC vs contract token |
| `tokens__quickstart.md` | <https://developers.stellar.org/docs/tokens/quickstart.md> | Asset quickstart |
| `learn__fundamentals__contract-development__authorization.md` | <https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization.md> | `require_auth`, nested contract auth |
| `learn__fundamentals__contract-development__storage__persisting-data.md` | <https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/persisting-data.md> | `instance` / `persistent` / `temporary` storage |
| `learn__fundamentals__contract-development__storage__state-archival.md` | <https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival.md> | TTL, `extend_ttl`, archival/restoration |
| `learn__fundamentals__contract-development__contract-interactions__tests.md` | <https://developers.stellar.org/docs/learn/fundamentals/contract-development/contract-interactions/tests.md> | Test contracts through `Env::register` + generated clients |
| `learn__fundamentals__stellar-data-structures__events.md` | <https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/events.md> | Events (topics/data) |
| `build__smart-contracts__getting-started__setup.md` | <https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup.md> | Rust + wasm target setup |
| `stellar-docs-llms.txt` | <https://developers.stellar.org/llms.txt> | Docs index for further links |
| — (web) | <https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/_migrating/index.html> | SDK 30 migration notes: CLI major must match, `deploy_contract`/`update_current_contract`, CAP-84 `MuxedAddress`, spec changes |
| — (web) | <https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/token/trait.StellarAssetInterface.html> | `authorized`, `set_authorized`, `clawback`, `trust` signatures |
| — (web) | <https://docs.rs/soroban-sdk/30.0.0/soroban_sdk/token/struct.StellarAssetClient.html> | Admin client calls |
| — (web) | <https://github.com/stellar/stellar-cli> / `stellar --help` | CLI 30.0.1 help output, captured in VERIFIED-FACTS |

## 3. Upstream repos cloned for reference (`references/repos/`, pinned 2026-12-15)

| Local folder | Repo | Commit | License | Why we read it |
|---|---|---|---|---|
| `stellar-guarded-feed` | <https://github.com/jf-cmyk/stellar-guarded-feed> | `83f7886da0c681ecc77019a86452f31c750d2509` | MIT | Current Full Orbit judge-facing README, one-click demo server, JS SDK 17.5 `contract.Client.from` + `basicNodeSigner` patterns, CLI setup scripts, `#[contractevent]` usage, TTL constants |
| `leontief` | <https://github.com/monalika-walia/leontief> | `750b72729573cb275be91333d9539fdc6469a1cd` | see repo `LICENSE` | Gated classic asset setup in tests (`IssuerFlags`, `set_authorized`) and testnet setup script, CI gates, fail-closed NAV patterns; prior art |
| `stellar-rfq` | <https://github.com/mystic-finance/Stellar-RFQ> | `9afddd0acf08df16aaf404e35c79b4dc5bea97ce` | see repo `Cargo.toml` (Apache-2.0) | Octarine Settlement prior art: `redemption_vault`, `claim_token`, docs/REDEMPTION_VAULT.md, testnet demo tx records; pattern for WAsm-deploying a token per batch in tests |
| `strata-vault-kit` | <https://github.com/BootNodeDev/strata-vault-kit> | `ba373cd38653c24fcadcbb001217cf5041eb41b4` | see repo `LICENSE` | Async vault / NAV oracle / threat model / TTL / test-plan docs; prior art |
| `alloy-stellar` | <https://github.com/0xDanomite/alloy-stellar> | `4ed8639e8e624d2b9674ac7edb665bbd5dcfa5da` | Apache-2.0 | Handling frozen / clawed-back assets in a fund (tests + code); prior art |
| `soroban-examples` | <https://github.com/stellar/soroban-examples> | `53536cff84f45f2a436f00afd3a9e7eb208cc783` | Apache-2.0 | Official SDK 30 reference: `token` (SEP-41 with `soroban-token-sdk` 30), `account`, `auth`, `events`, `ttl`, `atomic_swap`, `timelock` |

> **Copying rule:** upstream repositories are for reading APIs and patterns. All
> Unqueue source is written originally for this submission (started 2026-12-15,
> inside the Full Orbit build window). Short attributions in docs note where an
> API pattern came from.

## 4. Testnet endpoints (verified live 2026-12-15)

| Service | URL | Proof |
|---|---|---|
| Stellar RPC | `https://soroban-testnet.stellar.org` | `getHealth` → `{"status":"healthy","latestLedger":6265816,...}`; `getLatestLedger` → protocol 30 |
| Horizon | `https://horizon-testnet.stellar.org` | root → `horizon_version` 30.0.1, `core_version` stellar-core 30.0.0 (root exposes no `protocol_version`; RPC `getLatestLedger` does), `network_passphrase` = `Test SDF Network ; September 2015` |
| Friendbot | `https://friendbot.stellar.org?addr=<G...>` | plain GET returns 400 (needs `addr`); JS SDK helper `server.fundAddress(address)` wraps it |
| Network passphrase | `Test SDF Network ; September 2015` | Horizon root + `Networks.TESTNET` in `@stellar/stellar-sdk` |
| Explorer | `https://stellar.expert/explorer/testnet/tx/<hash>` and `/contract/<id>` | same convention as guarded-feed scripts; validate links after first deploy |

Testnet Circle USDC (reference only, **not** used for the hermetic MVP demo):
`USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (from
`references/repos/stellar-guarded-feed/scripts/setup.mjs`). Testnet USDC is
fragmented across issuers/venues, so Unqueue issues its own disclosed mock USDC
classic asset for reproducible runs.

## 5. External market / prior-art sources (from the pre-build scan)

These informed the problem pitch and prior-art section. Numbers are secondary
sources and should be re-checked before quoting in the final README; the
competitive facts marked *repo-verified* were checked directly in the clones.

- RedStone RWA report coverage on Stellar distributed RWA (~$3.56B Oct 2026;
  ~0.1% / ~$4.2M in lending collateral; 83% with no on-chain market) — secondary
  summary from the Dec 14–15 scan; re-verify before final submission.
- Octarine Settlement docs in clone: `references/repos/stellar-rfq/docs/REDEMPTION_VAULT.md`,
  `docs/DEMO_TRANSACTIONS.md`, `contracts/redemption_vault/src/lib.rs`,
  `contracts/claim_token/src/lib.rs` — *repo-verified*.
- Strata kit docs in clone: `references/repos/strata-vault-kit/docs/kit-spec.md`,
  `docs/strata-product-and-architecture.md`, `AGENTS.md` — *repo-verified*.
- Leontief clone: `references/repos/leontief/leontief-prototype-spec.md`,
  `tests/src/lib.rs`, `scripts/setup_testnet.sh` — *repo-verified*.
- Alloy clone: `references/repos/alloy-stellar/contracts/fund/src/lib.rs` and
  `src/test.rs` (clawback/freeze handling) — *repo-verified*.
- Guarded Feed clone: `references/repos/stellar-guarded-feed/README.md`,
  `package.json`, `scripts/account.mjs`, `scripts/setup.mjs` — *repo-verified*.
- Centrifuge ERC-8161 (transferable pending redemption requests, Ethereum),
  RedStone Settle (off-chain RWA liquidation settlement, KYC'd LPs, EVM),
  Upshift Clear (`clrRWA` receipt token, EVM), Symbiotic Liquid Lane (EVM),
  Pontoro/Archax Automated Liquidity Pool (Stellar pilot, Oct 2026), AXIS
  (`axis.markets`, Soroban orderbook) — from the Dec 14–15 competitive scan;
  links/claims to be refreshed when cited in the final README.
- Full Orbit builds snapshot (165 submissions, `C:\Users\HP\AppData\Local\Temp\fullorbit_builds_full.txt`)
  and Ideas page text — background only, not part of the repo.

## 6. How to refresh this pack

```powershell
# Re-clone a reference at a newer commit into references/repos/<name>
git -C references/repos/<name> fetch --depth 1 origin main
git -C references/repos/<name> checkout FETCH_HEAD
git -C references/repos/<name> rev-parse HEAD   # update the table above

# Re-download an official doc
Invoke-WebRequest -Uri 'https://developers.stellar.org/docs/tokens/control-asset-access.md' -OutFile 'references/docs/stellar-docs-control-asset-access.md'
```

## 7. Design research consulted (2026-12-16)

Two passes informed the UI: data-visualization guidance retained from the first console
pass, and the eventual **"Exit Clearing House"** direction — a security-print broadsheet
meets a live clearing terminal. The visual language is Unqueue-specific: bone paper,
ink rules, forest terminal panels, an acid-lime signal accent, stamped statuses,
perforated receipts, ledger rows, and guilloche rosettes.

| Source | URL | Applied principle |
|---|---|---|
| Carbon Design System — dashboards | <https://carbondesignsystem.com/building-blocks/data-visualization/dashboards/> | Establish hierarchy, limit metrics, use consistent color, and use whitespace to clarify priority |
| Carbon Design System — chart anatomy | <https://carbondesignsystem.com/building-blocks/data-visualization/chart-anatomy/> | Keep titles qualitative, use direct labels where possible, and provide axes, ticks, and tooltips as context |
| Carbon Design System — axes and labels | <https://carbondesignsystem.com/building-blocks/data-visualization/axes-and-labels/> | Do not interpolate across unavailable time periods; label gaps in time-series data |
| Carbon Design System — legends | <https://carbondesignsystem.com/building-blocks/data-visualization/legends/> | Avoid unnecessary legends for a single series and keep labels concise |
| Carbon Design System — color palettes | <https://carbondesignsystem.com/building-blocks/data-visualization/color-palettes/> | Use restrained, accessible sequential/status colors; do not use gradients to imply data progression |
| Prestige UI | <https://prestigeui.com/blocks/dashboard-sales> | Compact headers, grouped summaries, and clear data-table treatment (structure only; visual language replaced) |
| affectUI | <https://github.com/flohoeller/affectui> | Stateful rows, readable status labels, purposeful motion, and accessible interaction patterns |
| Big Shoulders Display (Google Fonts / The Big Shoulders Project Authors) | <https://github.com/google/fonts/tree/main/ofl/bigshouldersdisplay> | Condensed heavy display face for the masthead, broadsheet headlines, stamps, and ticket numerals. SIL OFL 1.1; latin subset self-hosted at `web/public/fonts/big-shoulders-display-latin.woff2`; license in `web/public/fonts/OFL-BigShouldersDisplay.txt` |
| Archivo (Google Fonts / Omnibus-Type) | <https://github.com/google/fonts/tree/main/ofl/archivo> | High-legibility grotesque for body copy, labels, and UI controls. SIL OFL 1.1; latin subset self-hosted at `web/public/fonts/archivo-latin.woff2`; license in `web/public/fonts/OFL-Archivo.txt` |
| DM Mono (Google Fonts / DM Mono Project Authors) | <https://github.com/google/fonts/tree/main/ofl/dmmono> | Monospace for addresses, telemetry, wire copy, chart annotations, and ledger/feed data. SIL OFL 1.1; latin subsets self-hosted at `web/public/fonts/dm-mono-400-latin.woff2` and `dm-mono-500-latin.woff2`; license in `web/public/fonts/OFL-DMMono.txt` |
| SIL Open Font License 1.1 | <https://openfontlicense.org> | License terms for the three self-hosted font families; full OFL texts ship alongside the font files |

These sources informed presentation and typography only. No third-party UI code, CSS
framework, chart library, icon pack, or runtime dependency was copied or loaded; icons
are inline SVG symbols, textures/rosettes are CSS gradients, and the self-hosted OFL
fonts are the only third-party assets.

## 8. Vercel deployment docs consulted (2026-12-16)

Fetched from Vercel's official documentation while preparing the GitHub-import
deployment. Local snapshots were kept outside the repo; the canonical URLs below are
the source of truth.

| Doc (last updated) | URL | Fact used |
|---|---|---|
| Static Configuration with `vercel.json` (2026-08-14) | <https://vercel.com/docs/project-configuration/vercel-json> | `framework: null` selects "Other"; `buildCommand`, `outputDirectory`, `fluid`, `functions[*].maxDuration`, `rewrites`, `headers` shapes |
| `vercel.json` JSON schema (fetched 2026-12-16) | <https://openapi.vercel.sh/vercel.json> | Confirms `framework: null` is valid and `buildCommand: ""` / `outputDirectory` are accepted strings |
| Configuring a Build (2026-08-28) | <https://vercel.com/docs/builds/configure-a-build> | Leaving Build Command empty skips the build step; Output Directory can be overridden in `vercel.json` |
| Using the Node.js Runtime with Vercel Functions (2026-08-11) | <https://vercel.com/docs/functions/runtimes/node-js> | `.mjs` is supported for native ES module handlers; Node runtime supports `fetch(request)` handlers |
| Functions API Reference (2026-08-11) | <https://vercel.com/docs/functions/functions-api-reference> | `export default { fetch(request) { ... } }` Web Standard signature with `Request`/`Response` |
| Supported Node.js versions (2026-02-27) | <https://vercel.com/docs/functions/runtimes/node-js/node-js-versions> | `package.json` `engines.node` `"24.x"` selects the latest Node 24.x |
| Advanced Node.js Usage (2026-04-27) | <https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration> | On Node.js 26, built-in `fetch` negotiates HTTP/2 and `response.statusText` is empty; pinned Node 24.x instead |
| Configuring Maximum Duration (2026-08-24) | <https://vercel.com/docs/functions/configuring-functions/duration> | `functions` entry `maxDuration` sets per-function duration in seconds |
| Vercel Functions Limits (2026-08-24) | <https://vercel.com/docs/functions/limitations> | Hobby maximum duration 300s; 250 MB uncompressed function size |
| Runtimes (2026-08-12) | <https://vercel.com/docs/functions/runtimes> | Read-only filesystem with writable `/tmp` scratch space (500 MB), per-instance and non-persistent |
| Rewrites on Vercel (2026-08-11) | <https://vercel.com/docs/routing/rewrites> | Same-application rewrites, named path parameters, and query strings in `destination` |
| Environment Variables (2026-09-17) | <https://vercel.com/docs/environment-variables> | Project environment variables per environment; changes apply to new deployments |
| Request headers (2025-12-13) | <https://vercel.com/docs/headers/request-headers> | `x-real-ip` and `x-vercel-forwarded-for` carry the visitor IP and resist upstream proxy overwrites; `x-forwarded-for` is the fallback |

The repository was imported and deployed to Vercel by its owner on 2026-12-16 at
<https://unqueue-one.vercel.app/>; read-only UI/API behavior was verified live from this
environment (`VERIFIED-FACTS.md` §13). The Vercel account/dashboard was not accessed,
and hosted scenario writes remain unverified until the six `DEMO_*_SECRET` variables
are added to that project and it is redeployed. See `DECISIONS.md` D-023.
