# ETHGlobal Agentic Markets — submission text

Copy each block into the matching field of the ETHGlobal project form. Code links are permalinks to commit [`ad4556a`](https://github.com/Xx1132/dallopay-agentic-markets/commit/ad4556ae313e665d93dcba6ada95e522c322761a), the last commit that changes code. Later commits change documentation only, so the linked lines are the same as on `main`. Status words follow one rule: **simulated** means nothing left this computer, **read-only** means a live public network was read and nothing was signed, **local fork** means a private copy of Base, and **testnet** means a public test network with test tokens.

## Project name

DalloPay Agentic Markets Rail

## Tagline

Agents buy services within a spending policy: cheapest quote, human approval above the limit, verifiable USDC settlement.

## Description

DalloPay Agentic Markets Rail is a purchase desk for AI agents. An agent states what it needs, for example a podcast transcript or a document translation. The desk compares quotes from a trusted catalog and picks the cheapest. A server-side spending policy then decides: purchases up to 5 USDC go ahead on their own, purchases up to 25 USDC wait for a person to approve the exact locked invoice, and anything above the per-purchase or 40 USDC daily limit is blocked. Open reservations count against the daily limit, and quotes expire after 15 minutes.

Before paying, the agent can ask Uniswap v3 on Base how much WETH buys exactly the invoice amount in USDC. The desk returns the quote and an unsigned SwapRouter02 transaction capped by policy; only a wallet can sign it. Settlement is either a labeled local simulation or, in testnet mode, a Hedera Token Service transfer of Circle's testnet USDC whose memo commits to the approved terms, followed by a Hedera Consensus Service audit message. Both are verified against the Mirror Node, and retries reuse the same transaction ID so an uncertain payment is never sent twice.

New during the event: an MCP server. Claude Desktop, Cursor or any MCP client can use the desk as six tools (policy, request, order, list, Uniswap quote, settle). The adapter holds only the agent credential and has no approval tool, so a person still approves larger purchases in the desk.

What is real and what is not:

| Part | Status |
| --- | --- |
| Purchase desk, policy, approvals, MCP server | Runs locally. 45 automated tests pass. Settlement in the default mode is **simulated**. |
| Uniswap quote on Base mainnet | **Read-only** live quote, for example 12 USDC at block `0x3f5a9b7` on 2026-12-05 through the MCP tool. |
| Uniswap swap execution | Executed and reconciled on a **local fork** of Base only. No swap was sent to public Base. |
| Hedera HTS payment and HCS audit message | **Testnet**: one 3 USDC purchase settled through the MCP adapter on 2026-12-05, with its HCS audit message ([payment](https://hashscan.io/testnet/transaction/0.0.11746207-1796477801-565778489), [audit](https://hashscan.io/testnet/transaction/0.0.11746207-1796477807-806850313)). |
| Catalog and vendors | Seeded demo data. No translation or transcript is delivered. No mainnet funds move, and there is no bridge between Base and Hedera. |

## How it's made

Node 22+, no web framework: an HTTP server (`node:http`) serves the desk and a JSON API with separate agent and operator credentials. The ledger is a JSON file written under an exclusive lock with fsync and atomic rename. The Uniswap adapter speaks raw JSON-RPC: it checks chain ID 8453, reads one block, calls QuoterV2 `quoteExactOutputSingle` on four WETH/USDC fee tiers at that block, and ABI-encodes `exactOutputSingle` inside a deadline `multicall` for SwapRouter02. The Hedera adapter uses `@hashgraph/sdk` 2.71.1 and a SQLite journal (`node:sqlite`) that reserves one transaction ID per invoice and phase before anything is submitted, then reconciles through the public Mirror Node. The MCP server is a dependency-free implementation of the stdio transport (newline-delimited JSON-RPC 2.0, protocol versions 2024-11-05 to 2025-11-25) that calls the desk's HTTP API, checked with the official MCP TypeScript SDK client 1.32.2. The pre-event prototype was written with OpenAI Codex; the in-event MCP server with Claude Code (details below).

## Continuity Track

DalloPay already built stablecoin payment links and verifiable receipts before this event ([DalloPay Solana Pay](https://github.com/Xx1132/dallopay-solana-pay/commit/3548317f9d8950418b8856f025febe25b3aadc3b), [DalloPay HSK Agent](https://github.com/Xx1132/dallopay-hsk-agent/commit/96ee76fcdc519cc872e4434b1459201d366c1ac7)). This repository's prototype, up to commit `23a2d8e` (2026-12-03 05:51 KST), was also written before the kickoff at 2026-12-04 02:00 KST and is pre-event work.

The in-event change is an MCP server that lets external agents use the purchase desk: commit `ad4556a` (2026-12-05 22:16 KST), 608 lines added across `src/mcp.mjs`, `test/mcp.test.mjs`, `scripts/hedera-testnet-setup.mjs`, `package.json` and `.env.example`. No pre-event source module was modified. Compare: https://github.com/Xx1132/dallopay-agentic-markets/compare/23a2d8e...main

AI disclosure: the pre-event prototype was written with OpenAI Codex. The in-event code, tests and documentation were written by Claude Code (Anthropic, Claude Opus 5.5) at the founder's request; the founder chose the direction and Claude Code chose and implemented the MCP adapter. No line-by-line human review of the in-event code is recorded. Full record: https://github.com/Xx1132/dallopay-agentic-markets/blob/main/docs/provenance.md

| In-event code | Permalink |
| --- | --- |
| The six MCP tools | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L90-L175 |
| Policy tool that withholds the desk's operator token | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L91-L110 |
| `request_purchase` (never pays, idempotent request ID) | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L111-L128 |
| `settle_purchase` (approved orders only, reconciles retries) | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L162-L174 |
| Desk client: agent credential only, HTTPS or loopback | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L177-L201 |
| JSON-RPC handler: version negotiation, tool calls, errors | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L211-L251 |
| stdio transport | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L254-L269 |
| End-to-end test: child process over stdio, human approval in the desk | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/test/mcp.test.mjs#L69-L161 |
| Testnet credential and payment reconciliation test | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/test/mcp.test.mjs#L163-L198 |

## Hedera

The desk settles approved purchases on Hedera testnet with Circle's USDC (`0.0.429274`). The HTS transfer's memo is `dallo:v1:<sha256>` over network, token, invoice, approval digest, payer, recipient, amount and topic. After the Mirror Node shows a successful transfer, the verifier checks the memo and both token legs to the exact micro-USDC amount. A separate HCS message records the invoice commitment, approval digest, transfer ID and consensus time, and is verified by topic, payer, bytes and sequence number. A SQLite journal fixes the transaction ID per invoice before submission, so retries, timeouts and restarts reconcile the same transaction instead of paying again. During the event, `scripts/hedera-testnet-setup.mjs` was added to prepare an operator (USDC association, HCS topic, demo merchant) and the MCP `settle_purchase` tool drives the same settlement path.

Evidence, Hedera testnet, 2026-12-05 (test tokens only): an MCP client requested a 3 USDC podcast transcript and settled it through `settle_purchase`.

- HTS payment: https://hashscan.io/testnet/transaction/0.0.11746207-1796477801-565778489 (`SUCCESS`, memo `dallo:v1:823c942c…96be1`, −3 USDC from `0.0.11746207`, +3 USDC to `0.0.11746219`)
- HCS audit message: https://hashscan.io/testnet/transaction/0.0.11746207-1796477807-806850313 (topic `0.0.11746218`, sequence 1; Mirror Node: https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11746218/messages/1)
- Payer 20 → 17 USDC, merchant 0 → 3 USDC. The first settle call returned pending, later calls reconciled the same transaction ID.
- Full record: https://github.com/Xx1132/dallopay-agentic-markets/blob/main/docs/hedera.md#testnet-run-during-the-event-december-5-2026
- Also: live read-only token check (`npm run verify:hedera`: `0.0.429274`, USDC, 6 decimals, active).

| Hedera code | Permalink |
| --- | --- |
| Approved terms and memo commitment | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/hedera.mjs#L17-L25 |
| HTS transfer verification (memo and both token legs) | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/hedera.mjs#L54-L61 |
| HCS audit message verification | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/hedera.mjs#L63-L70 |
| Journal: one transaction ID per invoice, reconcile-only after expiry | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/hedera.mjs#L73-L134 |
| `TransferTransaction` and `TopicMessageSubmitTransaction` | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/hedera.mjs#L136-L147 |
| Testnet client and operator | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/hedera.mjs#L149-L164 |
| Setup: USDC association, HCS topic, demo merchant (in-event) | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/scripts/hedera-testnet-setup.mjs#L63-L93 |

## Uniswap Foundation

Before paying, an agent can price the invoice in WETH with Uniswap v3 on Base mainnet. The adapter asks QuoterV2 for an exact-output quote (exactly the invoice amount in USDC) on the four direct WETH/USDC fee tiers at one block, takes the pool that needs the least WETH, and caps the input at the smaller of the policy limit and a 50-basis-point slippage ceiling. It then encodes an unsigned SwapRouter02 `exactOutputSingle` inside a `multicall` with a deadline 120 seconds after the quoted block. A separate wallet adapter submits that transaction only on explicit confirmation and reconciles it by checking the router call and an exact USDC `Transfer` to the payer. During the event the quote became an MCP tool (`quote_funding`), so an external agent can price a purchase before asking to settle it.

Evidence: read-only live quotes on Base mainnet, most recently through the MCP tool on 2026-12-05 at 13:17:37 UTC, block `0x3f5a9b7`: exactly 12 USDC for an expected 0.0094152757946975 WETH, capped at 0.009462352173670988 WETH, 0.01% pool. A swap was executed and reconciled on a local Anvil fork of Base (transaction `0xf78d354a…7b0a` on the fork only). No swap was sent to public Base.

| Uniswap code | Permalink |
| --- | --- |
| Base deployment addresses (QuoterV2, SwapRouter02, WETH, USDC) | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/uniswap.mjs#L2-L9 |
| Exact-output quote across fee tiers at one block | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/uniswap.mjs#L51-L97 |
| QuoterV2 `quoteExactOutputSingle` call | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/uniswap.mjs#L73-L81 |
| Unsigned SwapRouter02 `multicall(deadline, exactOutputSingle)` | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/uniswap.mjs#L100-L122 |
| Wallet execution with explicit confirmation | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/swap-wallet.mjs#L18-L55 |
| Receipt reconciliation: router call and exact USDC transfer | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/swap-wallet.mjs#L58-L83 |
| MCP `quote_funding` tool (in-event) | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/mcp.mjs#L148-L161 |

## Spending policy (shared by all tracks)

| Policy code | Permalink |
| --- | --- |
| Limits: 5 USDC autonomous, 25 per purchase, 40 per day, 15-minute quotes | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/market.mjs#L17-L20 |
| Policy check: allowlist, buyer budget, per-purchase and daily limits with reservations | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/market.mjs#L158-L167 |
| Planning: cheapest quote, approval digest, decision | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/market.mjs#L176-L208 |
| Reservation re-checks policy and the approved digest | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/market.mjs#L220-L240 |
| Agent and operator credentials on the HTTP API | https://github.com/Xx1132/dallopay-agentic-markets/blob/ad4556ae313e665d93dcba6ada95e522c322761a/src/server.mjs#L138-L158 |

## Links

- Repository: https://github.com/Xx1132/dallopay-agentic-markets
- In-event compare: https://github.com/Xx1132/dallopay-agentic-markets/compare/23a2d8e...main
- Continuity and AI disclosure: https://github.com/Xx1132/dallopay-agentic-markets/blob/main/docs/provenance.md
- Demo script (2:45): https://github.com/Xx1132/dallopay-agentic-markets/blob/main/docs/demo.md
- Demo video (2:53, 1080p, English narration, no music, re-rendered in the DalloPay brand palette on 6 Dec): https://drive.google.com/file/d/1__BPzhznRPehyOA9S4nq8zkS9anatobW/view?usp=drivesdk
- Uniswap integration feedback (prize requirement): [FEEDBACK.md](../FEEDBACK.md) · submitted to developers.uniswap.org/hackathon-feedback on 2026-12-06.
