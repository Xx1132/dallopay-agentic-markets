# Uniswap integration feedback

Written for the Uniswap Foundation prize at **ETHGlobal Agentic Markets** (December 2026), from building
[DalloPay Agentic Markets Rail](README.md). This is what we actually hit while integrating Uniswap v3 on Base
into an agent-run purchase desk, not a summary of the docs.

## What we integrated

An AI agent prices a USDC invoice in WETH before it asks to settle. In `src/uniswap.mjs` the adapter:

- verifies `eth_chainId` is 8453 (Base) and reads one block number,
- calls QuoterV2 `quoteExactOutputSingle` at that block on the four direct WETH/USDC fee tiers
  (0.01%, 0.05%, 0.30%, 1%) and keeps the pool that needs the least WETH,
- caps the input at the smaller of the policy ceiling and a 50-basis-point slippage ceiling,
- ABI-encodes `exactOutputSingle` inside `multicall(uint256 deadline, bytes[] data)` for SwapRouter02, and
  returns it **unsigned** to a wallet that must confirm explicitly (`src/swap-wallet.mjs`);
- reconciles delivery by checking the router call and an exact USDC `Transfer` to the payer.

During the event the same read became an MCP tool (`quote_funding`), so any MCP client can price a purchase.
The live quote in our demo was exactly 12 USDC for an expected 0.008871477140137208 WETH at Base block
`0x3f6cf2c`; a swap was only executed on a local Anvil fork, never on public Base.

## What worked well

- The [Base deployment addresses](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments)
  page is the one thing we needed and it was correct: QuoterV2 `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a`,
  SwapRouter02 `0x2626664c2603336E57B271c5C0b26F421741e481`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`.
- Quoting at a single explicit block makes quotes comparable across fee tiers and makes an expiry honest.
  This was the most useful property for an agent: the quote, the deadline and the cap can all be derived
  from one number.
- `quoteExactOutputSingle` matches how an invoice works. We need *exactly* 12 USDC out, not a fixed WETH in,
  and exact-output was the right primitive.

## What was hard

1. **Exact-output is under-documented relative to exact-input.** Almost every example is `exactInputSingle`.
   For payments the invoice amount is the fixed side. A first-class "I need exactly N USDC" example, including
   how `amountInMaximum` interacts with slippage, would have removed most of our guesswork.
2. **No SDK-free quoting path is documented.** We deliberately have zero runtime dependencies (raw JSON-RPC plus
   our own ABI encoding) because the desk is a Node server with no wallet library. Every Uniswap example assumes
   ethers/viem/wagmi. A minimal `eth_call` + ABI snippet for QuoterV2 would cover server-side and agent use.
3. **Choosing a pool means N calls, not one.** To pick the cheapest of four fee tiers you must quote each tier;
   the docs describe the quoter per pool. Batching guidance (or a note that N calls at one block is the intended
   pattern) would help.
4. **Block-pinned reads and public RPCs.** `eth_call` at a specific block is what makes a quote checkable, but
   public Base endpoints behave differently under pinned reads and rate limits. We ended up treating "quote at
   block B, expiry B+120s" as the contract with the user, and had to handle a public RPC that could not serve a
   pinned call. Guidance on which public endpoints support pinned `eth_call` (or "use a provider you control")
   would save a debugging day.
5. **Verifying delivery is not described as a recipe.** For a payment agent the question is "did exactly this
   much USDC arrive at this account". We had to write receipt reconciliation ourselves: check the transaction
   target is SwapRouter02, decode the multicall, and find an exact USDC `Transfer` to the payer. A short
   "how to verify a swap you did not execute yourself" section would be valuable for agent builders.
6. **Agent-safety guidance is missing.** An autonomous agent needs: a hard input cap independent of the quote, a
   deadline it cannot extend, a recipient it cannot change, and an explicit human approval above a threshold.
   The protocol supports all of this; the docs do not frame it as the checklist an agent integration needs.

## What would help next

- A dependency-free quoting example (JSON-RPC + ABI) next to the SDK examples.
- An "exact output for invoices" page: quoter call, `amountInMaximum`, deadline, and receipt verification.
- A short agent-integration checklist: pin the block, cap the input, fix the recipient, verify the `Transfer`,
  and never let the model choose any of those values at signing time.
- Optional: a documented tool schema for MCP-style clients, so an agent can request a quote the same way it
  requests a payment.

We would use all four. The protocol was the easy part; the integration surface for agents is where the time went.

— Hyunwook Jung, DalloPay (Seoul), 6 December 2026
