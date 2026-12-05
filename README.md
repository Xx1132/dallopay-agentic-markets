# DalloPay Agentic Markets Rail

A procurement agent compares service quotes, requests a person's approval when the price exceeds its authority, and records how a USDC invoice was settled. This repository extends DalloPay's payment-link and verifiable-receipt concepts.

## Build provenance

Work on this prototype began on December 3, 2026 in Korea **before** the ETHGlobal Agentic Markets opening at December 4, 02:00 KST (December 3, 17:00 UTC). The commits up to `23a2d8e` are pre-event work. Any Continuity submission must identify a real feature developed during the event, link its diff against this baseline, disclose the use of AI and verify its eligibility with the organizers and relevant partners. Repository creation, code timestamps and test results are not evidence of prize eligibility. **During the event** (December 5, 2026) an MCP server for the purchase desk was added in commit [`ad4556a`](https://github.com/Xx1132/dallopay-agentic-markets/commit/ad4556ae313e665d93dcba6ada95e522c322761a). The diff against the baseline, the checks and the AI disclosure are in [docs/provenance.md](docs/provenance.md#in-event-change).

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

## Connect an agent over MCP (added during the event)

`src/mcp.mjs` exposes the purchase desk to any Model Context Protocol client over stdio. Start the desk first (`npm start`); the adapter talks to it at `RAIL_URL` (default `http://127.0.0.1:3000`).

| Tool | What it does |
| --- | --- |
| `get_spending_policy` | Mode, limits in USDC, spent and reserved today, purchasable services. |
| `request_purchase` | Picks the cheapest trusted quote and applies the policy. Returns `approved`, `awaiting_approval` or `blocked`. Never pays. Same `request_id`, same order. |
| `get_order`, `list_orders` | Read orders and their next step. |
| `quote_funding` | Read-only Uniswap v3 quote on Base for exactly the order amount in USDC. |
| `settle_purchase` | Pays an approved order: local simulation in demo mode, Hedera testnet USDC plus an HCS audit message in testnet mode. Retries reconcile the same payment. |

There is no approval tool. An order above the agent's own limit waits until a person approves it in the desk with the operator credential, and the adapter never passes on the demo operator token. In `hedera-testnet` mode give the adapter `RAIL_AGENT_TOKEN` so the desk accepts its orders.

Claude Desktop (Settings › Developer › Edit Config, `claude_desktop_config.json`) and Cursor (`.cursor/mcp.json`) both take this shape. On Windows, write the path with doubled backslashes:

```json
{
  "mcpServers": {
    "dallopay-purchase-desk": {
      "command": "node",
      "args": ["C:\path\to\dallopay-agentic-markets\src\mcp.mjs"],
      "env": { "RAIL_URL": "http://127.0.0.1:3000" }
    }
  }
}
```

The adapter was checked with the test suite and with the official MCP TypeScript SDK client (1.32.2, protocol `2025-11-25`). We have not yet run it inside Claude Desktop or Cursor. Any MCP client can also start it with `npm run mcp`.

## Partner integrations and evidence

| Component | Execution and evidence in this prototype |
| --- | --- |
| Uniswap v3 on Base mainnet | QuoterV2 prices exact-output WETH → USDC across four fee tiers at a single block. The web desk returns unsigned SwapRouter02 calldata. A separate wallet adapter submits an explicitly confirmed transaction and reconciles exact USDC delivery. A recorded read-only probe obtained a quote for **1 USDC** from two public RPC endpoints. The recorded quote has expired. On a local Anvil fork of Base, the wallet adapter executed a swap and verified delivery of exactly 1 USDC from the receipt. No swap was broadcast to public Base. During the event, the MCP `quote_funding` tool returned a live read-only quote for exactly 12 USDC at Base block `0x3f5a9b7` on December 5 ([details](docs/provenance.md#in-event-change)). [Quoter and router](src/uniswap.mjs) · [Wallet execution and reconciliation](src/swap-wallet.mjs) · [Probe results and reproduction](docs/uniswap.md) |
| Hedera testnet | The adapter builds a native USDC transfer, verifies its receipt on the Mirror Node, and writes and reconciles a separate HCS message. A live read checked token ID `0.0.429274` and six decimals. During the event, one 3 USDC purchase settled on testnet through the MCP adapter: [HTS payment](https://hashscan.io/testnet/transaction/0.0.11746207-1796477801-565778489) and [HCS audit message](https://hashscan.io/testnet/transaction/0.0.11746207-1796477807-806850313) ([details](docs/hedera.md#testnet-run-during-the-event-december-5-2026)). [Source](src/hedera.mjs) · [Testnet configuration and verification](docs/hedera.md) |

Choose **Fetch live quote** while an order is approved or awaiting review. Set `BASE_RPC_URL` if you have a preferred Base RPC. With an approved order and a configured `BASE_RECIPIENT`, the response also includes an unsigned swap for review. `UNISWAP_MAX_INPUT_WEI` bounds WETH input. The optional quote requirement in the UI makes a successful live quote a prerequisite for that settlement attempt. A Base swap would deliver Base USDC; the testnet payment draws on a separate Hedera balance. There is no bridge in this prototype.

To reproduce the public read on Hedera, run `npm run verify:hedera`. For submission to the test network, follow the account, token association and HCS topic setup in the Hedera guide. Configure the following server-side values and restart the server. Since December 5, `npm run setup:hedera` creates the topic, a demo merchant and the two desk tokens from an operator ID and key in `.env` (copy `.env.example`), and `npm run start:testnet` starts the desk with `.env`.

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

The repo includes a [2-minute 45-second recording plan with English narration](docs/demo.md), a [Continuity and AI disclosure](docs/provenance.md) and the [ETHGlobal submission text](docs/ethglobal-submission.md).
