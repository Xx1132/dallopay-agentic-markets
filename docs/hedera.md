# Hedera testnet settlement and audit

An approved invoice draws from a separately funded Hedera testnet treasury. A native Hedera Token Service transfer sends test USDC and commits the exact approved invoice terms in its transaction memo. After the public Mirror Node confirms that transfer, Hedera Consensus Service (HCS) records a compact receipt on the configured topic. The two receipts have independent states so an audit delay can never trigger a second payment.

## Reproduce the read-only check

```sh
node src/hedera.mjs
```

The command reads the public token record, checks Circle's token ID `0.0.429274`, the USDC symbol, six decimals and active status, then prints the source URL. A runner behind an HTTP(S) proxy can use `node --use-env-proxy src/hedera.mjs` on Node 24. This command publishes no transactions.

## Run with a funded testnet operator

1. Use Node 24 and install the dependencies with `npm ci --include=optional`. The live adapter imports `@hashgraph/sdk` version `2.71.1`.
2. Create a testnet operator, fund it with test HBAR for fees, associate the operator and merchant with token `0.0.429274` and fund the operator with test USDC. Set the trusted catalog recipient to the merchant's numeric testnet account ID. Mainnet accounts and Base USDC cannot fund this transfer.
3. Provision a testnet HCS topic with the operator's public key as the submit key, or supply an existing testnet topic permitting the operator to submit. Copy its numeric topic ID. Signatures stay in the server process. HTS and HCS transactions each have a 1 test-HBAR maximum network fee.
4. Enable the server's testnet mode as described in the root README. The operator supplies a numeric `payer`, a server-only `privateKey` (DER hex, `ed25519:<raw-hex>`, or `ecdsa:<raw-hex>`), the numeric `topicId` and a persistent `journalDir`. The store must survive restarts and be shared by all worker processes handling that treasury. Back it up together with the app's order and policy records.
5. Run the agent's usual quote and approval flow. For pending receipts, reconcile the same order ID. Find the HTS transfer in the returned HashScan link and open `audit.mirrorUrl` for the HCS topic message. The read-only mirror may take time to index a transaction after consensus.

## What gets verified

The memo `dallo:v1:<sha256>` commits to the network, token, invoice ID, approval digest, payer, recipient, amount in micro-USDC, and audit topic. After a successful top-level `CRYPTOTRANSFER`, the verifier compares the memo plus both token legs and their exact amounts against the approved terms. The HCS message stores the invoice commitment, approval digest, transfer ID, consensus timestamp, token, amount and recipient. Its verifier checks the recorded operator, HCS topic, message bytes, consensus timestamp and sequence number. Public audit contents omit the plain invoice ID and user prompt.

`hedera-testnet.sqlite` inserts a unique transaction ID for `(invoiceId, phase)` before network submission. Retries use that same ID and disable SDK ID regeneration. Neither a timeout nor a missing mirror record frees a reservation. Once the 120-second validity window closes, further calls only query the original ID. A late record can still finish reconciliation. A definitive consensus rejection returns `failed`; an inconsistent or missing record stays `pending`. A confirmed HTS payment remains confirmed while HCS indexing catches up. Never rename an invoice or reset its journal to retry an uncertain payment. The testnet operator should independently reconcile the dedicated treasury before writing off a permanently unresolved ID.

## Evidence for the pre-event prototype

`node --test test/hedera.test.mjs` covers fixed transaction IDs across connections and restart, ambiguous/expired transactions, exact payment verification and an independently retried audit. With the pinned SDK installed, an additional offline test serializes both real transaction types. The public token metadata read ran successfully. A funded testnet transfer and HCS message remain unverified, so the repository includes no project payment transaction ID.

[Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [Live testnet token metadata](https://testnet.mirrornode.hedera.com/api/v1/tokens/0.0.429274) · [Testnet Mirror Node API](https://testnet.mirrornode.hedera.com/api/v1/docs/) · [Hiero JavaScript SDK](https://github.com/hiero-ledger/hiero-sdk-js) · [Testnet account portal](https://portal.hedera.com/) · [Circle testnet faucet](https://faucet.circle.com/)
