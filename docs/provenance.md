# Continuity and AI disclosure

## Timeline and scope

DalloPay had already developed the payment-link, stablecoin invoice and verifiable receipt concepts before Agentic Markets. Its earlier public work includes the following dated commit histories.

| Prior project | Public reference |
| --- | --- |
| DalloPay Solana Pay | [Solana Pay baseline commit](https://github.com/Xx1132/dallopay-solana-pay/commit/3548317f9d8950418b8856f025febe25b3aadc3b) |
| DalloPay HSK Agent | [HashKey Chain baseline commit](https://github.com/Xx1132/dallopay-hsk-agent/commit/96ee76fcdc519cc872e4434b1459201d366c1ac7) |

The market, spend policy, quote adapter, settlement adapter, interface, tests and accompanying documents in this initial prototype were developed before the December 3, 2026 17:00 UTC kickoff (December 4 at 02:00 in Seoul). They belong to the pre-event baseline. A Continuity submission needs a separately identified, substantive change made during the event and a comparison against this baseline. That change is described in [In-event change](#in-event-change).

## In-event change

| Item | Value |
| --- | --- |
| Pre-event baseline | [`23a2d8e`](https://github.com/Xx1132/dallopay-agentic-markets/commit/23a2d8e181030a391f882b40f931d57b33b86313), committed 2026-12-03 05:51 KST (2026-12-02 20:51 UTC) |
| Kickoff | 2026-12-04 02:00 KST (2026-12-03 17:00 UTC) |
| First in-event commit | [`ad4556a`](https://github.com/Xx1132/dallopay-agentic-markets/commit/ad4556ae313e665d93dcba6ada95e522c322761a), committed 2026-12-05 22:16 KST (13:16 UTC) |
| Compare against the baseline | [23a2d8e...main](https://github.com/Xx1132/dallopay-agentic-markets/compare/23a2d8e...main) |

**Feature: an MCP server for the purchase desk.** Before the event, only a person in the browser or a script calling the HTTP API could use the desk. `src/mcp.mjs` lets any Model Context Protocol client (Claude Desktop, Cursor, an agent built on an MCP SDK) use it as a set of tools over the stdio transport: `get_spending_policy`, `request_purchase`, `get_order`, `list_orders`, `quote_funding` (Uniswap on Base, read-only) and `settle_purchase`. The adapter calls the running desk's HTTP API, so the desk stays the only owner of the ledger and the only place where the spending policy runs. It carries at most the agent credential (`RAIL_AGENT_TOKEN`), never passes on the demo operator token that `/api/config` gives the local browser, and has no approval tool: an order above the agent's own limit waits until a person approves it in the desk. `scripts/hedera-testnet-setup.mjs` prepares a testnet operator (USDC association, HCS topic, demo merchant, desk tokens) and appends only missing values to `.env`.

`git diff --stat 23a2d8e ad4556a`, the code part of the change:

```text
 .env.example                     |  10 ++
 package.json                     |   5 +-
 scripts/hedera-testnet-setup.mjs | 109 ++++++++++++++++
 src/mcp.mjs                      | 275 +++++++++++++++++++++++++++++++++++++++
 test/mcp.test.mjs                | 210 ++++++++++++++++++++++++++++++
 5 files changed, 608 insertions(+), 1 deletion(-)
```

The only pre-event file the code commit changes is `package.json` (three new scripts: `mcp`, `start:testnet`, `setup:hedera`). The market, policy, Uniswap, Hedera and HTTP modules are unchanged. Later in-event commits change documentation only, unless the compare view shows otherwise.

| Check, December 5, 2026 | Result |
| --- | --- |
| `npm test` on Node 24.21.0, Windows 11 | 45 of 45 pass: the 42 pre-event tests and 3 new ones. The new tests run the adapter as a child process over stdio against a local desk, approve an order through the desk's operator endpoint, and cover testnet credentials, payment reconciliation, input validation and protocol negotiation. |
| Interoperability with the official MCP TypeScript SDK client (`@modelcontextprotocol/sdk` 1.32.2, protocol `2025-11-25`), run outside the repository | Connected over stdio, listed the six tools, read the policy, requested and settled a simulated purchase, received `isError` for an over-precise budget and JSON-RPC error `-32602` for an unknown `approve_purchase` tool. |
| Live read-only Uniswap quote through `quote_funding` | At 2026-12-05 13:17:37 UTC, Base block `0x3f5a9b7`, the 0.01% WETH/USDC pool: exactly 12 USDC for an expected 0.0094152757946975 WETH, capped at 0.009462352173670988 WETH. Read-only JSON-RPC; the quote expired two minutes later. Nothing was signed or sent. |
| Hedera testnet purchase through the MCP adapter | 2026-12-05 13:36 UTC: the SDK client requested a 3 USDC purchase and settled it on Hedera testnet. [HTS payment](https://hashscan.io/testnet/transaction/0.0.11746207-1796477801-565778489) `SUCCESS` with both token legs, [HCS audit message](https://hashscan.io/testnet/transaction/0.0.11746207-1796477807-806850313) sequence 1 on topic `0.0.11746218`. Payer 20 → 17 USDC, merchant 0 → 3 USDC. Test tokens only. [Full record](hedera.md#testnet-run-during-the-event-december-5-2026). |
| Claude Desktop, Cursor | Configuration documented in the README. Not run with these applications by us. |

### AI use in the in-event change

Claude Code (Anthropic), running the Claude Opus 5.5 model, created the Hedera testnet operator key on the operator's machine, requested the faucets (the founder completed the portal faucet's reCAPTCHA), ran the testnet purchase, and wrote `src/mcp.mjs`, `test/mcp.test.mjs`, `scripts/hedera-testnet-setup.mjs`, the new `package.json` scripts, `.env.example`, this section, `docs/ethglobal-submission.md` and the README and demo updates, and ran the checks above, on December 5, 2026. The founder asked for one working in-event feature and suggested two candidates, an MCP adapter for the purchase-desk tools or an automatic receipt and policy audit report. Claude Code chose the MCP adapter. The commits carry a `Co-Authored-By: Claude` trailer. No line-by-line human review of the in-event code is recorded at the time of writing. The founder's request, in Korean, with account details omitted:

> 현재 최신 커밋(`23a2d8e`)은 대회 시작(2026-12-04 02:00 KST) 이전 작업이다. Continuity 트랙 요건을 맞추기 위해, 대회 기간 중 실제 동작하는 신규 기능 1가지(예: Purchase Desk 툴을 외부 에이전트가 바로 호출할 수 있는 `MCP` 서버 어댑터 또는 자동 결제 영수증/정책 감사 리포트 기능)를 `src/`에 추가 구현하고 테스트(`npm test`)를 통과시켜 줘. `docs/provenance.md`에 `23a2d8e` 베이스라인 대비 이번 신규 기능의 `git diff` 요약과 AI 활용 내역을 솔직하게 기록해 줘.

## Human and AI contributions

The founder supplied the product brief, selected Uniswap and Hedera, specified approval and spend-limit behavior, and requested feature-sized commits, runnable tests, a demo and reviewer links. This record establishes product direction. There is no verified human-authored implementation or operator-signed network transaction in this baseline record.

OpenAI Codex was used to author and revise the implementation, tests, UI and documentation. Its work is grouped below so a reviewer can inspect the original commits. The external model adapter in the application serves a different purpose: when configured, it classifies a buyer's request into one of the supported services. It has no authority to approve a purchase.

| Work assisted by Codex | Files |
| --- | --- |
| Service selection, optional model classification, buyer budgets, approval state and ledger | `src/market.mjs`, `test/market.test.mjs` |
| Base quotes, unsigned router transactions, wallet execution and receipt verification | `src/uniswap.mjs`, `src/swap-wallet.mjs`, `test/uniswap.test.mjs`, `test/swap-wallet.test.mjs`, `docs/uniswap.md` |
| Hedera USDC transfer, Mirror Node verification, HCS audit and retries | `src/hedera.mjs`, `test/hedera.test.mjs`, `docs/hedera.md` |
| HTTP endpoints, role checks, settlement orchestration and tests | `src/server.mjs`, `src/workflow.mjs`, `test/server.test.mjs` |
| Purchase desk, install metadata, documentation and recording sequence | `public/`, `package.json`, `package-lock.json`, `README.md`, `docs/demo.md`, this disclosure |

## Founder brief

The project-specific requirements supplied before coding are reproduced below in Korean. Personal account details have been omitted. The later timing decision was to proceed immediately and identify the resulting prototype as pre-event work.

> ETHGlobal “Agentic Markets” 해커톤 제출용 전용 공개 GitHub 레포지토리를 새로 만들고 구현해 줘.
>
> 주제: DalloPay Agentic Markets Rail — AI 에이전트가 자율적으로 서비스/상품 견적을 확인하고, 지출 한도·승인 가드레일(Human-in-the-loop) 안에서 스테이블코인 결제를 정산하는 온체인 레일.
>
> Continuity Track 기반이므로 기존 달로페이 결제 코어 개념을 확장하되, 이번 해커톤 전용 에이전트 마켓 모듈을 이 새 Public 레포에 구현할 것.
>
> 파트너 트랙 2종 실제 코드 연동. Uniswap Foundation: AI 에이전트가 결제 전 보유 토큰을 목표 스테이블코인(USDC 등)으로 스왑하는 Uniswap 라우팅/쿼트 연동 모듈. Hedera: 저비용 스테이블코인 정산 및 에이전트 결제 내역 감사 로깅(Hedera EVM 또는 Consensus Service) 연동 모듈. 한쪽 연동이 현실적으로 막히면 어떤 걸 빼야 할지 바로 알려줘.
>
> 반드시 Public(공개) 레포로 생성할 것. 절대 한 번에 몰아 커밋하지 말고, 기능 단위로 쪼개서 최소 6~10회 이상 순차 커밋할 것. 테스트 코드가 실제로 통과하게 만들고, 실행 가능한 데모 화면/API를 제공할 것.
>
> 제출용 GitHub 레포 URL, Uniswap과 Hedera 핵심 코드 라인 URL, 2~4분짜리 데모 영상 녹화 순서를 정리할 것. 배경음악 없이 영문 음성 설명을 입힐 수 있는 흐름으로 구성할 것.

## Handoff for any future submission

Record the exact baseline SHA, the first and last in-event SHAs, and a compare link in the submission. Document who implemented or reviewed each in-event change and include relevant specs, prompts and planning files if a spec-driven workflow is used. Disclose prior work in writing to ETHGlobal and describe it in the project form and video. Prize listings identify the sponsors; eligibility depends on their event-specific conditions.

[Event-specific submission rules](https://ethglobal.com/events/agenticmarkets/info/details) · [ETHGlobal rules on pre-existing work](https://ethglobal.com/rules) · [Agentic Markets partner prizes](https://ethglobal.com/events/agenticmarkets/prizes)
