/** Uniswap v3, Base mainnet. Deployment and ABI references are in docs/uniswap.md. */
export const BASE_UNISWAP = Object.freeze({
  chainId: 8453,
  tokenIn: '0x4200000000000000000000000000000000000006', // WETH, 18 decimals
  tokenOut: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // native USDC, 6 decimals
  quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  router: '0x2626664c2603336E57B271c5C0b26F421741e481',
});

const FEES = Object.freeze([100, 500, 3000, 10000]);
const QUOTE_TTL = 120;
const UINT_MAX = (1n << 256n) - 1n;
const MAX_EXACT_OUTPUT = (1n << 255n) - 1n;
const QUOTE_EXACT_OUTPUT_SINGLE = 'bd21704a';
const EXACT_OUTPUT_SINGLE = '5023b4df';
const MULTICALL_WITH_DEADLINE = '5ae401dc';

function positiveUnits(value, name, maximum = UINT_MAX) {
  if (!['string', 'bigint'].includes(typeof value) || !/^[1-9]\d{0,77}$/.test(String(value))) {
    throw new Error(name + ' must be a positive integer in atomic units');
  }
  const amount = BigInt(value);
  if (amount > maximum) throw new Error(name + ' exceeds the supported range');
  return amount;
}

const uintWord = (value) => BigInt(value).toString(16).padStart(64, '0');
const addressWord = (address) => address.slice(2).toLowerCase().padStart(64, '0');
const quantity = (value) => typeof value === 'string' && /^0x(0|[1-9a-f][0-9a-f]*)$/i.test(value);

function rpcClient(url, fetchImpl) {
  let id = 0;
  return async function request(method, params = []) {
    const requestId = ++id;
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Base RPC HTTP ' + response.status);
    const result = await response.json();
    if (result.id !== requestId || result.error || result.result == null) {
      throw new Error('Base RPC could not complete ' + method);
    }
    return result.result;
  };
}

/** Request the exact USDC invoice amount, choosing the least WETH among available direct pools. */
export async function quoteUniswap({
  amountOutUnits, maxInputWei, slippageBps = 50,
  rpcUrl = process.env.BASE_RPC_URL || 'https://mainnet.base.org', fetchImpl = fetch,
}) {
  const amountOut = positiveUnits(amountOutUnits, 'amountOutUnits', MAX_EXACT_OUTPUT);
  const budget = positiveUnits(maxInputWei, 'maxInputWei');
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10000) {
    throw new Error('slippageBps must be an integer from 0 to 10000');
  }

  const rpc = rpcClient(rpcUrl, fetchImpl);
  const chain = await rpc('eth_chainId');
  if (!quantity(chain) || BigInt(chain) !== 8453n) throw new Error('Expected Base mainnet (8453)');
  const block = await rpc('eth_getBlockByNumber', ['latest', false]);
  if (!quantity(block.number) || !quantity(block.timestamp)) throw new Error('Invalid Base block header');
  const blockTime = Number(BigInt(block.timestamp));
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = blockTime + QUOTE_TTL;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || blockTime > now + 30) {
    throw new Error('Base RPC returned a stale or future block');
  }

  const attempts = await Promise.allSettled(FEES.map(async (fee) => {
    const data = '0x' + QUOTE_EXACT_OUTPUT_SINGLE + addressWord(BASE_UNISWAP.tokenIn)
      + addressWord(BASE_UNISWAP.tokenOut) + uintWord(amountOut) + uintWord(fee) + uintWord(0);
    const result = await rpc('eth_call', [{ to: BASE_UNISWAP.quoter, data }, block.number]);
    if (typeof result !== 'string' || !/^0x[0-9a-f]{256}$/i.test(result)) throw new Error('Invalid QuoterV2 response');
    const amountIn = BigInt(result.slice(0, 66));
    if (amountIn === 0n) throw new Error('Invalid zero input');
    return { fee, amountIn, gasEstimate: BigInt('0x' + result.slice(-64)).toString() };
  }));

  const routes = attempts.filter((item) => item.status === 'fulfilled').map((item) => item.value);
  if (routes.length === 0) throw new Error('No executable Uniswap WETH/USDC quote at this block');
  const best = routes.reduce((a, b) => a.amountIn <= b.amountIn ? a : b);
  if (best.amountIn > budget) throw new Error('Uniswap WETH input exceeds the spending cap');
  if (expiresAt <= Math.floor(Date.now() / 1000)) throw new Error('Uniswap quote expired while routing');
  const slippageCeiling = (best.amountIn * BigInt(10000 + slippageBps) + 9999n) / 10000n;
  const cap = slippageCeiling < budget ? slippageCeiling : budget;

  return Object.freeze({
    mode: 'live', chainId: BASE_UNISWAP.chainId, tokenIn: BASE_UNISWAP.tokenIn, tokenOut: BASE_UNISWAP.tokenOut,
    blockNumber: block.number, expiresAt, fee: best.fee, gasEstimate: best.gasEstimate,
    amountOutUnits: amountOut.toString(), amountInWei: best.amountIn.toString(), maxInputWei: cap.toString(),
    slippageBps, quotedPools: routes.length,
  });
}

/** Build an unsigned SwapRouter02 multicall with an onchain deadline. Supply a server-issued quote. */
export function prepareUniswapSwap({ quote, recipient }) {
  if (!quote || quote.mode !== 'live' || quote.chainId !== BASE_UNISWAP.chainId ||
      quote.tokenIn !== BASE_UNISWAP.tokenIn || quote.tokenOut !== BASE_UNISWAP.tokenOut || !FEES.includes(quote.fee)) {
    throw new Error('Expected a Base WETH/USDC live quote');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(quote.expiresAt) || quote.expiresAt <= now || quote.expiresAt > now + QUOTE_TTL + 30) {
    throw new Error('Invalid or expired Uniswap quote');
  }
  if (typeof recipient !== 'string' || !/^0x[0-9a-f]{40}$/i.test(recipient) || BigInt(recipient) < 3n) {
    throw new Error('Expected a nonzero recipient excluding router sentinel addresses');
  }
  const out = positiveUnits(quote.amountOutUnits, 'amountOutUnits', MAX_EXACT_OUTPUT);
  const cap = positiveUnits(quote.maxInputWei, 'maxInputWei');
  if (positiveUnits(quote.amountInWei, 'amountInWei') > cap) throw new Error('Input cap below quote');
  const swap = EXACT_OUTPUT_SINGLE + addressWord(BASE_UNISWAP.tokenIn) + addressWord(BASE_UNISWAP.tokenOut)
    + uintWord(quote.fee) + addressWord(recipient) + uintWord(out) + uintWord(cap) + uintWord(0);
  // multicall(uint256,bytes[]) wraps one dynamic bytes argument containing exactOutputSingle.
  const paddedSwap = swap.padEnd(Math.ceil(swap.length / 64) * 64, '0');
  const data = '0x' + MULTICALL_WITH_DEADLINE + uintWord(quote.expiresAt) + uintWord(64)
    + uintWord(1) + uintWord(32) + uintWord(swap.length / 2) + paddedSwap;
  return { chainId: 8453, to: BASE_UNISWAP.router, value: '0x0', data };
}
