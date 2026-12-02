import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_UNISWAP, quoteUniswap, prepareUniswapSwap } from '../src/uniswap.mjs';

const word = (value) => BigInt(value).toString(16).padStart(64, '0');
const recipient = '0x1234432112344321123443211234432112344321';

function rpcFixture({ chain = '0x2105', blockAge = 1, poolInputs = { 500: 1001, 3000: 1000 } } = {}) {
  const block = { number: '0xabc123', timestamp: '0x' + (Math.floor(Date.now() / 1000) - blockAge).toString(16) };
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    const reply = (obj) => Response.json({ id, jsonrpc: '2.0', ...obj });
    if (method === 'eth_chainId') return reply({ result: chain });
    if (method === 'eth_getBlockByNumber') return reply({ result: block });
    assert.equal(method, 'eth_call');
    const [tx, tag] = params;
    assert.equal(tag, block.number);
    assert.equal(tx.to, '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a');
    assert.equal(tx.data.slice(0, 10), '0xbd21704a');
    const words = tx.data.slice(10).match(/.{64}/g);
    assert.equal(words.length, 5);
    assert.equal(BigInt('0x' + words[0]), BigInt(BASE_UNISWAP.tokenIn));
    assert.equal(BigInt('0x' + words[1]), BigInt(BASE_UNISWAP.tokenOut));
    assert.equal(BigInt('0x' + words[2]), 1250000n);
    assert.equal(BigInt('0x' + words[4]), 0n);
    const fee = Number(BigInt('0x' + words[3]));
    if (!(fee in poolInputs)) return reply({ error: { code: 3, message: 'execution reverted' } });
    if (poolInputs[fee] === 'malformed') return reply({ result: '0x00' });
    return reply({ result: '0x' + [poolInputs[fee], 1234567n, 2, 67543].map(word).join('') });
  };
  return { fetchImpl, calls };
}

const base = { amountOutUnits: '1250000', maxInputWei: '9999' };

test('queries deployed QuoterV2 at one fixed block and chooses the available least-input pool', async () => {
  const fixture = rpcFixture();
  const quote = await quoteUniswap({ ...base, fetchImpl: fixture.fetchImpl });
  assert.deepEqual(fixture.calls.map((c) => c.method), ['eth_chainId', 'eth_getBlockByNumber', ...Array(4).fill('eth_call')]);
  assert.deepEqual([quote.fee, quote.amountInWei, quote.maxInputWei, quote.quotedPools, quote.blockNumber],
    [3000, '1000', '1005', 2, '0xabc123']);
  assert.equal(quote.amountOutUnits, '1250000');
  assert.equal(quote.gasEstimate, '67543');
  assert.equal(JSON.parse(JSON.stringify(quote)).mode, 'live');
});

test('caps slippage at policy maximum, rounds up tiny fractions, and rejects an over-budget route', async () => {
  const fetchImpl = rpcFixture({ poolInputs: { 500: 1001 } }).fetchImpl;
  const unrestricted = await quoteUniswap({ ...base, fetchImpl });
  assert.equal(unrestricted.maxInputWei, '1007');
  const capped = await quoteUniswap({ ...base, maxInputWei: '1003', fetchImpl });
  assert.equal(capped.maxInputWei, '1003');
  await assert.rejects(quoteUniswap({ ...base, maxInputWei: '999', fetchImpl }), /exceeds the spending cap/);
});

test('rejects wrong network, stale block, missing liquidity and malformed data', async () => {
  await assert.rejects(quoteUniswap({ ...base, fetchImpl: rpcFixture({ chain: '0x1' }).fetchImpl }), /Base mainnet/);
  await assert.rejects(quoteUniswap({ ...base, fetchImpl: rpcFixture({ blockAge: 125 }).fetchImpl }), /stale/);
  await assert.rejects(quoteUniswap({ ...base, fetchImpl: rpcFixture({ poolInputs: { 500: 'malformed', 3000: 0 } }).fetchImpl }), /No executable/);
});

test('requires bounded decimal atomic amounts before accessing a network', async () => {
  const fetchImpl = () => assert.fail('invalid request performed network I/O');
  for (const input of ['0', '-23', 2, '1.25', (2n ** 255n).toString()]) {
    await assert.rejects(quoteUniswap({ ...base, amountOutUnits: input, fetchImpl }), /amountOutUnits/);
  }
  await assert.rejects(quoteUniswap({ ...base, slippageBps: -1, fetchImpl }), /slippageBps/);
});

test('encodes a deadline, exact recipient, exact invoice output and spend cap into unsigned SwapRouter02 calldata', async () => {
  const quote = await quoteUniswap({ ...base, maxInputWei: '1001', fetchImpl: rpcFixture().fetchImpl });
  const tx = prepareUniswapSwap({ quote, recipient });
  assert.deepEqual([tx.chainId, tx.to, tx.value], [8453, '0x2626664c2603336E57B271c5C0b26F421741e481', '0x0']);
  const hex = tx.data.slice(2);
  const atWord = (data, idx) => BigInt('0x' + data.slice(idx * 64, (idx + 1) * 64));
  assert.equal(hex.slice(0, 8), '5ae401dc');
  const args = hex.slice(8);
  const array = args.slice(Number(atWord(args, 1)) * 2);
  assert.equal(atWord(args, 0), BigInt(quote.expiresAt));
  assert.equal(atWord(array, 0), 1n);
  const element = array.slice(64 + Number(atWord(array, 1)) * 2);
  const byteLength = Number(atWord(element, 0));
  assert.equal(byteLength, 4 + 7 * 32);
  const swap = element.slice(64, 64 + byteLength * 2);
  assert.equal(swap.slice(0, 8), '5023b4df');
  const params = swap.slice(8);
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => atWord(params, i)), [
    BigInt(BASE_UNISWAP.tokenIn), BigInt(BASE_UNISWAP.tokenOut), 3000n, BigInt(recipient), 1250000n, 1001n, 0n,
  ]);
  assert.match(element.slice(64 + byteLength * 2), /^0{56}$/);
});

test('requires live, unexpired matching quotes, consistent limits and a valid recipient', async () => {
  const quote = await quoteUniswap({ ...base, fetchImpl: rpcFixture().fetchImpl });
  for (const changes of [{ mode: 'fixture' }, { chainId: 1 }, { expiresAt: 0 }, { maxInputWei: '10' }, { fee: 999 }]) {
    assert.throws(() => prepareUniswapSwap({ quote: { ...quote, ...changes }, recipient }));
  }
  for (const invalid of ['0.0.12', '0x0000000000000000000000000000000000000000', '0x0000000000000000000000000000000000000002']) {
    assert.throws(() => prepareUniswapSwap({ quote, recipient: invalid }), /recipient/);
  }
});
