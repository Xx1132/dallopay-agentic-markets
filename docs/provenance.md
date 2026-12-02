# Continuity and AI disclosure

## Timeline and scope

DalloPay had already developed the payment-link, stablecoin invoice and verifiable receipt concepts before Agentic Markets. Its earlier public work includes the following dated commit histories.

| Prior project | Public reference |
| --- | --- |
| DalloPay Solana Pay | [Solana Pay baseline commit](https://github.com/Xx1132/dallopay-solana-pay/commit/3548317f9d8950418b8856f025febe25b3aadc3b) |
| DalloPay HSK Agent | [HashKey Chain baseline commit](https://github.com/Xx1132/dallopay-hsk-agent/commit/96ee76fcdc519cc872e4434b1459201d366c1ac7) |

The market, spend policy, quote adapter, settlement adapter, interface, tests and accompanying documents in this initial prototype were developed before the December 3, 2026 17:00 UTC kickoff (December 4 at 02:00 in Seoul). They belong to the pre-event baseline. A future Continuity submission needs a separately identified, substantive change made during the event and a comparison against this baseline. This document currently identifies no such change.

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
