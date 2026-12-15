# Prior art and differentiation

Checked directly in the pinned clones (`references/repos/`, commits in
[`SOURCES.md`](./SOURCES.md)) unless marked *secondary* (from the Dec 14–15
competitive scan; re-verify before quoting in the final README).

## Repo-verified projects

### Octarine Settlement — `stellar-rfq` (closest prior art)
- `contracts/redemption_vault`: batches RWA redemptions, one batch at a time, two
  modes: AUTO (settler sends from a `redemption_account` through a call verifier and
  pays what arrives) or MANUAL (operator redeems off-chain, pays in ≥ an oracle NAV
  floor). Timelocked governance, optional fee up to 20%, optional holder gate.
- `contracts/claim_token`: SEP-41 claim token deployed per batch by the vault, with
  the RWA's decimals, minted 1:1 to depositors, burnable for a share of proceeds.
  With a gate set, holders other than the vault must pass it.
- Docs and demo: `docs/REDEMPTION_VAULT.md`, `docs/DEMO_TRANSACTIONS.md` show testnet
  runs with tTBILL and Circle USDC.
- **What it does not have (repo-verified):** no discount bid book or any secondary
  market contract; no handling of issuer-authorized classic assets (no
  `set_authorized`/`authorized(vault)` check, no freeze/clawback shortfall
  accounting); its claim token can be gated rather than deliberately unrestricted for
  the gated-asset use case; its holder entry is permissionless rather than an
  issuer-approved gated deposit flow.
- **Overlap we must disclose:** per-batch SEP-41 receipt token deployed by a vault,
  holder claims after funding, manual issuer-funded payout with a NAV floor, claim
  dust handling. Unqueue's receipts and accounting are written from scratch; our
  README credits Octarine as the nearest prior art.

### Strata Vault Kit — `strata-vault-kit`
- White-label tokenized vault for attested assets: request → escrow → NAV attestation
  → claim; identity/KYC claim-based gate; non-transferable claims; operator-funded
  payouts; timelocks; extensive threat model and test suite.
- **Difference:** Unqueue's exit asset must be *transferable without KYC* to let
  permissionless LPs price and fund the wait; Strata restricts entry to verified
  wallets and its claims are not a market. Strata's docs are a useful bar for
  invariants/threat-model quality.

### Leontief — `leontief`
- Gated classic asset (`AUTH_REQUIRED | AUTH_REVOCABLE`) used as collateral through a
  wrapper share token, fail-closed oracle adapter, Blend pool with whitelisted
  liquidators.
- **Difference:** Leontief gates liquidators; Unqueue removes the gate at the exit
  layer: the vault is the issuer-approved RWA holder, receipts are unrestricted, and
  anyone can bid.

### Alloy — `alloy-stellar`
- Multi-asset RWA fund; shares priced with RedStone/Reflector oracles; tests and code
  handle clawback/freeze on fund assets. A fund product, not an exit rail for other
  issuers' gated assets. Useful reference for asset-control test flags
  (`IssuerFlags::{RequiredFlag, RevocableFlag, ClawbackEnabledFlag}`) and clawback
  accounting.

### Guarded Feed — `stellar-guarded-feed`
- Full Orbit project started 2026-12-14: judge-facing README table, one-click testnet
  demo with server-funded accounts, JS SDK 17.5 `contract.Client.from` +
  `basicNodeSigner`, CLI setup scripts, CI. Presentation benchmark; not a competitor
  to Unqueue (price oracle).

## Secondary / other ecosystems (re-check before quoting)
- **Centrifuge ERC-8161** — transferable pending redemption requests on Ethereum
  (closest EVM analogue to receipt trading; different chain and compliance model).
- **RedStone Settle** — off-chain RWA liquidation settlement with KYC'd LPs (EVM).
- **Upshift Clear** — `clrRWA` receipt token (EVM), not an open bid book on Stellar.
- **Symbiotic Liquid Lane** — EVM liquidity for redemption queues.
- **Pontoro / Archax Automated Liquidity Pool** — Stellar pilot (Oct 2026), closed
  institutional liquidity pool, not permissionless and not a gated-asset exit market.
- **AXIS (`axis.markets`)** — Soroban orderbook (from the scan); generic trading
  infrastructure, not a redemption/receipt market.
- **DTCC-custodied assets expected on Stellar H1 2027** — market timing signal
  (*secondary*).

## Differentiation in one table

| Feature | Octarine `redemption_vault` | Strata kit | Leontief | Unqueue |
|---|---|---|---|---|
| Target asset | RWA in its vault | attested assets (KYC-gated) | gated classic asset | gated classic RWA (`AUTH_REQUIRED` + `REVOCABLE` + `CLAWBACK_ENABLED`) |
| Issuer-approval aware | no | no | gated liquidators | **yes** — vault must be `authorized(vault)` on the SAC; freeze/clawback shortfall blocks new deposits/funding |
| Exit token | per-batch SEP-41 claim token, optional gate | non-transferable claim | share wrapper | per-epoch SEP-41 receipt, deliberately ungated |
| Secondary market | none | none | Blend with whitelisted liquidators | **on-chain USDC-escrowed discount bid book, open to anyone** |
| Funding | AUTO via verified calls or MANUAL operator with NAV floor | operator-funded | interest | issuer agent pays **actual USDC received**, floor vs step-limited non-decreasing NAV, surplus distributed |
| Permissionless close | n/a | maybe | n/a | yes, once cutoff passes |
| Claim safety under issuer freeze | unclear | n/a | n/a | funded claims always payable from vault USDC |

## Market context (secondary, to re-verify before final README)

- Stellar distributed RWA ≈ $3.56B (Oct 2026, RedStone report coverage), of which
  ≈ $4.2M (≈0.1%) is used as on-chain lending collateral; ≈83% has no on-chain
  market.
- Permissioned/gated funds (e.g. Spiko eurSAFO, BENEFIT/BENJI, WisdomTree funds) hold
  assets that cannot move outside their KYC circle, so secondary liquidity is
  structurally absent. Unqueue's wedge: issuers who already approve a redemption
  counterparty can approve the vault once and let a permissionless market price and
  fund the queue.

## Honesty rules for the README and video

- State Octarine as nearest prior art and list the overlap above.
- State clearly that the issuer's classic asset remains permissioned; Unqueue does
  not bypass KYC of the RWA, it only makes the redemption claim transferable.
- Disclose mocked parts: mock RWA issuer, mock issuer agent, mock USDC, demo keys.
