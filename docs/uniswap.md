# Uniswap funding quote

An agent with Base WETH can price the conversion needed for a USDC invoice before making a spending decision. The adapter takes the exact invoice amount in USDC atomic units and a separate maximum WETH input in wei. Both values are decimal strings. One USDC is `1000000` units and one WETH is `1000000000000000000` wei.

## Try a read-only quote

Run this from the repository root with Node 22 or later and a reachable Base mainnet RPC. Set `BASE_RPC_URL` to override the default public endpoint. This example requests exactly one USDC and permits up to 0.01 WETH. That cap illustrates policy and does not represent a market price.

```sh
node --input-type=module -e "import {quoteUniswap} from './src/uniswap.mjs'; console.log(await quoteUniswap({amountOutUnits:'1000000',maxInputWei:'10000000000000000'}))"
```

The adapter verifies chain ID 8453, reads a fresh block, then calls the deployed QuoterV2 at that block on four direct WETH/USDC fee tiers (0.01%, 0.05%, 0.30%, 1%). Among the pools that return an executable quote, it selects the one requiring the least WETH. The result records the block number, chosen fee, input, exact output, expiry and count of successful pool quotes. The selection compares WETH input before transaction fees. The QuoterV2 gas estimate describes the simulated pool swap. An executing wallet pays Base transaction fees separately.

## Prepare a swap for wallet review

Use `prepareUniswapSwap({quote, recipient})` on a fresh quote obtained by this process. It returns an unsigned transaction addressed to the deployed SwapRouter02. The inner `exactOutputSingle` call encodes the intended Base recipient, exact USDC amount and maximum WETH input. The cap is the smaller of the policy ceiling and the slippage-adjusted quote. The outer `multicall(uint256,bytes[])` enforces a deadline 120 seconds after the quoted block timestamp.

Signing is an external wallet operation. Executing this transaction requires Base WETH, a WETH allowance for SwapRouter02, and Base ETH for gas. A submitted swap would credit USDC on Base. The Hedera component settles from separately funded Hedera inventory. A Base quote or unsigned transaction gives no evidence of a swap, bridging or Hedera settlement.

## Verification

Run `node --test test/uniswap.test.mjs` to verify routing, ABI encoding, caps, expiry and network validation against deterministic RPC fixtures. For live quote evidence, record a successful result from the command above with its block number. For any claim of an executed swap, retain the confirmed Base transaction hash and inspect its token transfers.

A pre-event read-only probe against the two Base RPC endpoints returned four pool quotes for exactly 1 USDC. Both selected the 0.01% pool at `597097370344975` wei WETH, with a 50-basis-point ceiling of `600082857196700` wei. The observed blocks were `0x3e3e37f` (mainnet.base.org) and `0x3e3e3b7` (base-rpc.publicnode.com). This historical quote has expired. The probe used only JSON-RPC reads.

[Uniswap Base deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments) · [QuoterV2 ABI](https://github.com/Uniswap/swap-router-contracts/blob/main/contracts/interfaces/IQuoterV2.sol) · [SwapRouter02 swap ABI](https://github.com/Uniswap/swap-router-contracts/blob/main/contracts/interfaces/IV3SwapRouter.sol) · [Deadline-aware multicall interface](https://github.com/Uniswap/swap-router-contracts/blob/main/contracts/interfaces/IMulticallExtended.sol) · [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses)
