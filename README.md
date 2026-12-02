# DalloPay Agentic Markets Rail

A procurement agent compares service quotes, requests a person's approval when the price exceeds its authority, and records how a USDC invoice was settled. This repository extends DalloPay's payment-link and verifiable-receipt concepts.

## Build provenance

Work on this prototype began on December 3, 2026 in Korea **before** the ETHGlobal Agentic Markets opening at December 4, 02:00 KST (December 3, 17:00 UTC). These commits are pre-event work. Any Continuity submission must identify a real feature developed during the event, link its diff against this baseline, disclose the use of AI and verify its eligibility with the organizers and relevant partners. Repository creation, code timestamps and test results are not evidence of prize eligibility.

## Run the purchase desk

Use Node **22.13 or newer**. From the repository root:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:3000**. The default purchase desk runs locally without credentials and creates its ledger under `data/demo/`. In another terminal run `npm test` for the automated suite. The local planner recognizes four service categories. To use an OpenAI-compatible model for classification, set `RAIL_MODEL` and `RAIL_MODEL_API_KEY`; `RAIL_MODEL_URL` optionally overrides the chat-completions URL. Classification can select a service. Trusted catalog records supply the price and recipient, and server policy authorizes each transaction.

| Try this in the purchase desk | Observable result on an empty ledger |
| --- | --- |
| **Podcast transcript**, check **Settle automatically when policy permits**, then **Run agent** | The agent selects Ink Studio at 3 USDC over Signal Works at 4.5 USDC and writes a local simulation receipt. |
| **Document translation**, then **Run agent** | Atlas Language quotes 12 USDC and Relay Studio quotes 15. The purchase pauses at **Review required**. Choose **Use demo operator token**, **Approve purchase**, then **Simulate settlement**. |
| **Over-limit render**, then **Run agent** | The lowest offer is 35 USDC. The 25 USDC per-purchase limit blocks payment even though the buyer entered a 40 USDC budget. |

The automatic threshold is 5 USDC, the daily limit is 40 USDC and open reservations count against the balance. Quotes for catalog services expire after 15 minutes. The catalog is seeded demo data; the prototype stops at procurement and settlement and does not deliver a translation or transcript. The server stores orders separately for each mode. Keep the ledger and the Hedera journal together across restarts. For a fresh recording, point `RAIL_DATA_DIR` to a new directory.

## Partner integrations and evidence

| Component | Execution and evidence in this prototype |
| --- | --- |
| Uniswap v3 on Base mainnet | QuoterV2 prices exact-output WETH → USDC across four fee tiers at a single block. The web desk returns unsigned SwapRouter02 calldata. A separate wallet adapter submits an explicitly confirmed transaction and reconciles exact USDC delivery. A recorded read-only probe obtained a quote for **1 USDC** from two public RPC endpoints. The recorded quote has expired. On a local Anvil fork of Base, the wallet adapter executed a swap and verified delivery of exactly 1 USDC from the receipt. No swap was broadcast to public Base. [Quoter and router](src/uniswap.mjs) · [Wallet execution and reconciliation](src/swap-wallet.mjs) · [Probe results and reproduction](docs/uniswap.md) |
| Hedera testnet | The adapter builds a native USDC transfer, verifies its receipt on the Mirror Node, and writes and reconciles a separate HCS message. A live read checked token ID `0.0.429274` and six decimals. Funded HTS settlement and HCS publication still need operator credentials and test balances. [Source](src/hedera.mjs) · [Testnet configuration and verification](docs/hedera.md) |

Choose **Fetch live quote** while an order is approved or awaiting review. Set `BASE_RPC_URL` if you have a preferred Base RPC. With an approved order and a configured `BASE_RECIPIENT`, the response also includes an unsigned swap for review. `UNISWAP_MAX_INPUT_WEI` bounds WETH input. The optional quote requirement in the UI makes a successful live quote a prerequisite for that settlement attempt. A Base swap would deliver Base USDC; the testnet payment draws on a separate Hedera balance. There is no bridge in this prototype.

To reproduce the public read on Hedera, run `npm run verify:hedera`. For submission to the test network, follow the account, token association and HCS topic setup in the Hedera guide. Configure the following server-side values and restart the server.

| Setting | Value |
| --- | --- |
| `RAIL_MODE` | `hedera-testnet` |
| `RAIL_AGENT_TOKEN`, `OPERATOR_TOKEN` | Distinct secrets of at least 24 characters for the agent and the human reviewer. |
| `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` | Dedicated testnet payer ID and signing key, kept on the server. |
| `HEDERA_RECIPIENT_ID` | A different, USDC-associated testnet merchant account. Built-in service listings pay this configured account in testnet mode. |
| `HEDERA_TOPIC_ID` | An HCS testnet topic the operator can write to. |

## HTTP demo

With the local server running, the following request selects and simulates a 3 USDC transcription. The example uses POSIX shell quoting. Reusing the same `requestId` with the same terms returns the recorded order.

```sh
curl -sS http://127.0.0.1:3000/api/agent/run \
  -H 'Content-Type: application/json' \
  -d '{"goal":"Transcribe a podcast","maxAmountUnits":"5000000","requestId":"podcast-001"}'
```

`GET /api/orders` lists purchase records. `POST /api/orders` evaluates a request and pauses before settlement. `POST /api/orders/{id}/approve` and `/reject` take an operator credential in `X-Operator-Token`. `POST /api/orders/{id}/settle` executes an approved order or reconciles an existing attempt. Send a JSON object with each POST. Testnet planning and settlement require `X-Agent-Token`. `POST /api/uniswap/quote` accepts `{"orderId":"…"}` for a payable order. To request a funding check on the execution path, include `"funding":"uniswap-quote"` in the run or settle body.

The repo includes a [2-minute 45-second recording plan with English narration](docs/demo.md) and a [Continuity and AI disclosure](docs/provenance.md).
