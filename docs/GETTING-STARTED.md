# Getting started: hosted UI walkthrough

This is the shortest path through Unqueue for a reviewer. It uses the hosted demo at
<https://unqueue-one.vercel.app/> and needs only a modern browser: no wallet
extension, no account, no real funds. Every account, asset, vault and book is created
on Stellar testnet with throwaway keys.

The walkthrough takes about three minutes plus roughly a minute of testnet
provisioning. You will take a gated mock RWA through a complete epoch: deposit it for
a transferable receipt, sell one receipt at a 10% discount, watch the issuer fund the
actual proceeds, and claim from both sides until the epoch settles.

> Screenshots were captured from the hosted deployment on **2026-12-17** at a 1440 px
> viewport. Each run deploys fresh contracts and keys, so your addresses, transaction
> hashes and session expiry will differ. All visible addresses and hashes are public
> testnet data; no secret is shown anywhere in the UI.

## 1. Open the demo

Open <https://unqueue-one.vercel.app/>. The masthead shows the live testnet status and
the sections used in this walkthrough: **Overview**, **The route**, **Epochs**,
**Book**, **Sandbox**, and **Stress tests**.

![Unqueue landing page with the Exit Clearing House hero](screenshots/getting-started-00-home.jpg)

The hero ticket is populated from the latest settled epoch on the shared demo
deployment. The guided sandbox below it does not reuse that vault: each visitor gets
a fresh vault and book, so experimenting cannot change the shared state or another
visitor's session.

Click **Sandbox** in the navigation, or the **Open the guided sandbox** button in the
hero. The sandbox section is headed **YOUR OWN VAULT. TEN ON-CHAIN STEPS.**

## 2. Start a sandbox

Before a session exists, the cards show empty states and **Ready to start**.

![Sandbox section before a session starts](screenshots/getting-started-01-sandbox-start.jpg)

Click **Start sandbox**. The browser generates a throwaway holder key and a throwaway
LP key with WebCrypto Ed25519, then sends them to the session endpoint. The server:

1. funds both accounts through Friendbot;
2. creates and authorizes their mock UNQRWA and UNQUSD trustlines;
3. deploys a fresh vault and discount book from the committed Wasm hashes;
4. mints 10 mock UNQRWA to the holder and 10 mock UNQUSD each to the LP and the
   shared issuer agent;
5. returns an HMAC-signed session token identifying the new contracts and public keys.

Provisioning usually takes 45–90 seconds. The status shows **Provisioning testnet
accounts and contracts (~45s)…**. When it finishes, the session card fills in.

![Sandbox session with throwaway accounts, contracts and 0/10 progress](screenshots/getting-started-02-session.jpg)

Confirm the starting point:

- four rows with shortened addresses and explorer links: **HOLDER · THROWAWAY**,
  **LP · THROWAWAY**, **VAULT · THIS SESSION**, **BOOK · THIS SESSION**;
- **0/10 steps complete**;
- holder UNQRWA **10.00**, LP UNQUSD **10.00**, and every other balance **0.00**;
- the transaction list already contains the 14 setup transactions.

The holder and LP secrets stay in this browser's `localStorage`; the session token
contains only public keys and contract IDs. **Refresh state** re-reads the chain.
**Start fresh sandbox** replaces the session; it does not reuse the old contracts.

## 3. Run the guided steps

Every step card shows the same anatomy: a step number, who signs it (**Server-signed**,
**Your holder key**, or **Your LP key**), what the step does, and one action. A ready
step shows **Run step**; a locked step shows **Locked**; a completed step shows
**Confirmed**. The counter at the top right of the guided path tracks progress.

Run the steps in order and wait for the toast and status line after each click. The
balances and transaction list update from a fresh on-chain read; there is no local
bookkeeping to trust.

### Phase A — open, deposit, register

#### 1. Open epoch

Click **Run step** on **Open epoch**. The shared issuer agent opens epoch 1 with a
100 UNQRWA cap and a deposit cutoff 45 seconds from the opening ledger time.

![Open epoch confirmed, 1/10](screenshots/getting-started-step-01-open-epoch.jpg)

Expect **1/10**, epoch status **Open**, and the cutoff panel showing **Deposit cutoff
closes in Ns**. The holder still holds 10.00 UNQRWA.

#### 2. Deposit 10 UNQRWA

Click **Run step** on **Deposit 10 UNQRWA**. Your holder key signs the deposit; the
vault transfers 10 mock UNQRWA from the holder and mints 10 epoch receipts 1:1.

![Deposit confirmed, 2/10](screenshots/getting-started-step-02-deposit.jpg)

Expect **2/10**, holder UNQRWA **0.00**, holder Receipts **10.00**, and vault UNQRWA
**10.00**. The holder now owns a transferable claim on the epoch.

#### 3. Register receipt

Click **Run step** on **Register receipt**. The admin registers this session's new
epoch receipt in its own discount book.

![Register receipt confirmed, 3/10](screenshots/getting-started-step-03-register-receipt.jpg)

Expect **3/10**. Balances do not change; the next step becomes available.

### Phase B — price the wait

#### 4. Post 90% bid

Click **Run step** on **Post 90% bid**. Your LP key escrows 0.9 mock UNQUSD for one
receipt at 90% of par.

![Post 90% bid confirmed, 4/10](screenshots/getting-started-step-04-post-bid.jpg)

Expect **4/10**, LP UNQUSD **9.10**, and Book escrow **0.90**. The bid is firm: the
escrow can only leave by a fill or the LP's own cancel.

#### 5. Fill 1 receipt

Click **Run step** on **Fill 1 receipt**. Your holder key sells one receipt to the LP
for 0.9 UNQUSD and keeps the other nine.

![Fill 1 receipt confirmed, 5/10](screenshots/getting-started-step-05-fill.jpg)

Expect **5/10**, holder UNQUSD **0.90**, holder Receipts **9.00**, LP Receipts
**1.00**, and Book escrow **0.00**. The LP has priced the wait; the holder has an
immediate, partial exit. **Close epoch** is now the next step.

### Phase C — close and settle

#### 6. Close epoch

The deposit cutoff is 45 seconds after **Open epoch**. If the countdown is still
running, the close button is disabled and reads **Waiting for cutoff · Ns**. That is
normal: wait for zero; the page refreshes its state and the button becomes **Run
step**. Do not reload the page.

Click **Run step** on **Close epoch**. The admin closes epoch 1 once the cutoff has
passed.

![Close epoch confirmed, 6/10](screenshots/getting-started-step-06-close-epoch.jpg)

Expect **6/10**, epoch status **Closed**, and the vault still holding 10.00 UNQRWA
awaiting NAV and funding. **Attest NAV 1.00** becomes the next step.

#### 7. Attest NAV 1.00

Click **Run step** on **Attest NAV 1.00**. The issuer agent attests 1.00 UNQUSD per
UNQRWA on-chain. The epoch stays **Closed** until it is funded.

![Attest NAV confirmed, 7/10](screenshots/getting-started-step-07-attest-nav.jpg)

Expect **7/10** and **NAV 1.00** in the epoch panel. The attestation records the value
and its timestamp; funding re-checks that the attestation is fresh.

#### 8. Fund 10 UNQUSD

Click **Run step** on **Fund 10 UNQUSD**. The issuer agent moves the 10 mock UNQRWA to
the redemption account and funds the epoch with 10 mock UNQUSD of actual proceeds.

![Fund epoch confirmed, 8/10](screenshots/getting-started-step-08-fund-epoch.jpg)

Expect **8/10**, epoch status **Funded**, vault UNQRWA **0.00**, vault UNQUSD
**10.00**. Claims are now open.

#### 9. Holder claims 9 receipts

Click **Run step** on **Holder claims 9 receipts**. Your holder key burns nine
receipts and receives 9.00 UNQUSD pro-rata.

![Holder claim confirmed, 9/10](screenshots/getting-started-step-09-holder-claim.jpg)

Expect **9/10**, holder UNQUSD **9.90**, holder Receipts **0.00**, and vault UNQUSD
**1.00** reserved for the LP.

#### 10. LP claims 1 receipt

Click **Run step** on **LP claims 1 receipt**. Your LP key burns the one filled
receipt, receives 1.00 UNQUSD, and the last claim settles the epoch.

![LP claim confirmed, 10/10 and Settled](screenshots/getting-started-step-10-lp-claim.jpg)

Expect **10/10**, LP UNQUSD **10.10**, LP Receipts **0.00**, vault and book balances
**0.00**, epoch status **Settled**, and the status **Sandbox complete — epoch
settled**.

## 4. Confirm the result

The outcome card is the reviewer's summary. It should read **Settled**, with holder
9.90 UNQUSD, LP 10.10 UNQUSD, and zero RWA/receipts at the vault and book.

![Expected settlement card, Settled](screenshots/getting-started-99-outcome.jpg)

| Account | UNQRWA | UNQUSD | Receipts |
|---|---|---|---|
| Holder | 0.00 | 9.90 | 0.00 |
| LP | — | 10.10 | 0.00 |
| Vault | 0.00 | 0.00 | — |
| Book escrow | — | 0.00 | — |

The transaction list should contain **24 rows**: 14 setup transactions and one for
each of the ten steps. Every row has a shortened hash and an ↗ link to
`stellar.expert/explorer/testnet/tx/<hash>`. The session card has four more explorer
links: two `account/...` links for the throwaway holder and LP, and two
`contract/...` links for this session's vault and book.

Click at least one transaction and one contract link. The transaction page should show
the invocation and its events; the contract page should show the session's isolated
vault or book, not the shared demo deployment. The full transaction hashes are in the
link targets and in `docs/TESTNET-EVIDENCE.md` for the verification runs.

## 5. If something goes differently

- **Deposit window expired.** The 45-second cutoff passed before the deposit landed.
  The UI marks the step **expired** and offers **Start fresh sandbox**. Start again and
  run the first steps promptly.
- **Waiting for cutoff · Ns.** This is the normal close-epoch state before the cutoff.
  The button is disabled until the countdown reaches zero; the page then refreshes and
  enables **Run step**. Reloading is unnecessary.
- **Sandbox rate limit reached — retry in Ns.** The session endpoint permits one new
  sandbox per client per minute. Wait for the countdown and start again.
- **Provisioning is slow or fails.** Provisioning is real testnet traffic (Friendbot,
  Horizon, RPC) and can be congested. Retry; the demo has no real funds at risk.
- **Session expired.** Session tokens live for 30 minutes. The UI clears the saved
  record and asks for a fresh sandbox.
- **Refresh restores, start fresh replaces.** A reload keeps the same session from
  `localStorage`. **Start fresh sandbox** creates new keys and contracts; the old
  session is not reused.
- **Sandbox writes are unavailable.** The hosted operator has not configured the four
  server role secrets. Read-only state and the stress-test preflights still work; the
  notice names the missing `DEMO_*_SECRET` variables.
- **Values differ from these screenshots.** Every run is fresh. Use the expected
  progress and balance shape, not the specific addresses, hashes or expiry time.

The sandbox never asks for a real wallet secret. If a page or message asks you to paste
one, stop: that is not this demo. Holder and LP keys are generated by the browser and
are worthless testnet keys.

## 6. Run it locally (optional)

The hosted deployment is the intended reviewer path. To run the same UI locally:

```powershell
npm install
npm start
# open http://localhost:8080
```

State reads work without secrets. Sandbox writes require the six `DEMO_*_SECRET`
variables described in [Run the demo](../README.md#run-the-demo); holder and LP keys
are still generated in the browser. The local server appends scenario evidence to
`docs/TESTNET-EVIDENCE.md`, while sandbox step evidence stays in the response and the
UI.

## Related documentation

| Document | What it covers |
|---|---|
| [`README.md`](../README.md) | Product overview, contracts, hosted sandbox endpoints and amounts |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) §12 | Sandbox modules, session lifecycle, API routes, security boundaries |
| [`VERIFIED-FACTS.md`](VERIFIED-FACTS.md) §14 | SDK/WebCrypto/token facts, local and hosted UI/API verification, status codes |
| [`DECISIONS.md`](DECISIONS.md) D-024 | Why the sandbox uses per-session contracts and browser-held keys |
| [`TESTNET-EVIDENCE.md`](TESTNET-EVIDENCE.md) | Public contracts and transaction hashes for the local and hosted runs |
