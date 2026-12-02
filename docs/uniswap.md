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

## Execute and verify on a private Base fork

With Node 22+ and Foundry installed, start an isolated fork in one terminal. The example uses Anvil's first default development account, which receives test ETH at startup.

```sh
anvil --fork-url https://mainnet.base.org --chain-id 8453 --host 127.0.0.1 --port 8545
```

From the repository root in a second terminal, confirm the client, then wrap test ETH and explicitly approve the bounded WETH amount. These commands target the local fork. If the public fork RPC rate-limits, substitute a Base provider you control in the Anvil startup command.

```sh
FORK=http://127.0.0.1:8545
ACCOUNT=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
WETH=0x4200000000000000000000000000000000000006
ROUTER=0x2626664c2603336E57B271c5C0b26F421741e481
cast rpc --rpc-url "$FORK" web3_clientVersion
cast send --rpc-url "$FORK" --unlocked --from "$ACCOUNT" --value 0.01ether "$WETH" 'deposit()'
cast send --rpc-url "$FORK" --unlocked --from "$ACCOUNT" "$WETH" 'approve(address,uint256)' "$ROUTER" 10000000000000000
node src/swap-wallet.mjs submit ./local-invoice-1.json 1000000 10000000000000000
node src/swap-wallet.mjs check ./local-invoice-1.json
```

Use one journal per intended payment. The CLI connects only to Anvil at `127.0.0.1:8545`, checks chain ID 8453, requests a fresh quote and prompts the local node's unlocked account through `eth_sendTransaction`. The submit command itself authorizes this fork transaction. Before the wallet call, the CLI claims the journal with exclusive creation. Repeating submit for that journal stops before sending a second transaction.

The `check` command performs reads. It verifies the mined transaction's sender, router, calldata, value and receipt identity, followed by an exact native USDC Transfer event to the signing account. A confirmed result describes inclusion in a Base block (or a private fork block when using this CLI). Keep private-fork transaction hashes labeled as local. Hedera payment and audit evidence are separate.

A wallet disconnect after broadcast may leave the intent unresolved. Recover the hash from wallet activity and run `node src/swap-wallet.mjs check ./local-invoice-1.json <hash>`. A missing receipt remains submitted. A reverted router call returns reverted. The caller should refresh the local fork tip with `cast rpc --rpc-url "$FORK" evm_mine` before requesting a new quote after leaving the fork idle.

## Use an external EIP-1193 wallet

A wallet application can call `executeApprovedSwap` from the user's explicit confirmation action. Supply the connected provider, the approval's expected account, the server-issued quote and `confirmed: true`. Implement `reserveIntent(draft)` as a durable create-if-absent operation keyed to that invoice. Persist the returned hash and pass the recorded submission to `reconcileSwap` for receipt verification. The module uses the signing account as the USDC recipient, verifies WETH balance and allowance against the cap, and leaves token approval to the user. The external wallet presents the final signing request. The local HTTP demo never invokes this wallet path automatically.

### Observed local-fork execution

The CLI ran against Anvil 1.7.1 seeded from Base block `0x3e3ef23` through a read-only RPC. A development account wrapped 0.01 fork ETH and approved 0.01 fork WETH. The router call delivered exactly 1 USDC equivalent on the fork with a maximum input of `600081385361863` wei. The reconciliation command returned `confirmed` and verified the recipient and amount in transfer log `0x0`.

| Local-fork evidence | Value |
|---|---|
| Transaction | `0xf78d354a071893f4a647e943790b2ea08c1b8528c74585e4ce4ef9a618157b0a` |
| Mined fork block | `0x3e3ef26` |
| Mined fork block hash | `0x4a1308e2eb59c99943d966f4407f130b7e2036b7e2bd6246d265d5e54043daba` |

Re-running the example creates a new local transaction and receipt. These hashes belong exclusively to the private fork.
