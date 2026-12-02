import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_UNISWAP } from '../src/uniswap.mjs';
import { executeApprovedSwap, reconcileSwap } from '../src/swap-wallet.mjs';

const account = '0xabc0000000000000000000000000000000000123';
const hash = '0x' + '8'.repeat(64);
const blockHash = '0x' + 'c'.repeat(64);
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');

function scenario(overrides = {}) {
  const state = { chain: '0x2105', wallet: account, balance: 10000, allowance: 10000, ...overrides };
  const calls = [];
  const quote = {
    mode: 'live', ...BASE_UNISWAP, fee: 500, amountInWei: '100', maxInputWei: '105',
    amountOutUnits: '1000000', expiresAt: Math.floor(Date.now() / 1000) + 60,
  };
  let draft, sent;
  const provider = {
    async request({ method, params }) {
      calls.push(method);
      if (method === 'eth_chainId') return state.chain;
      if (method === 'eth_accounts') return [state.wallet];
      if (method === 'eth_call') {
        assert.equal(params[0].to, BASE_UNISWAP.tokenIn);
        const balanceOf = params[0].data.startsWith('0x70a08231');
        const words = word(account).slice(2) + (balanceOf ? '' : word(BASE_UNISWAP.router).slice(2));
        assert.equal(params[0].data, (balanceOf ? '0x70a08231' : '0xdd62ed3e') + words);
        return word(balanceOf ? state.balance : state.allowance);
      }
      if (method === 'eth_sendTransaction') {
        assert.ok(draft, 'durable reservation precedes request');
        [sent] = params;
        if (state.sendError) throw state.sendError;
        return hash;
      }
      if (method === 'eth_getTransactionReceipt') {
        if (state.pending) return null;
        return { transactionHash: hash, status: '0x1', from: account, to: BASE_UNISWAP.router, blockNumber: '0x157', blockHash,
          logs: [{ address: BASE_UNISWAP.tokenOut,
            topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', word(42), word(account)],
            data: word(1000000), logIndex: '0xa', ...state.log }], ...state.receipt };
      }
      if (method === 'eth_getTransactionByHash') {
        return { hash, from: account, to: BASE_UNISWAP.router, value: '0x0', input: sent.data, blockHash, ...state.tx };
      }
      assert.fail('unexpected wallet call ' + method);
    },
  };
  const args = { provider, quote, expectedAccount: account, confirmed: true, reserveIntent: async (record) => {
    if (draft) throw new Error('intent already reserved');
    draft = record;
  } };
  return { provider, state, calls, args, submit: () => executeApprovedSwap(args) };
}

test('authorized signer submits exactly once, then checks pending and confirmed delivery without another send', async () => {
  const app = scenario({ pending: true });
  const submitted = await app.submit();
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.transactionHash, hash);
  assert.equal((await reconcileSwap({ provider: app.provider, submission: submitted })).status, 'submitted');
  app.state.pending = false;
  const confirmed = await reconcileSwap({ provider: app.provider, submission: submitted });
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.usdcTransferLogIndex, '0xa');
  assert.equal(confirmed.blockHash, blockHash);
  await assert.rejects(app.submit(), /intent already reserved/);
  assert.equal(app.calls.filter((c) => c === 'eth_sendTransaction').length, 1);
});

test('fails closed before signing on wrong chain, account, funds, allowance, explicit confirmation or expired quote', async () => {
  for (const initial of [{ chain: '0x1' }, { wallet: '' }, { balance: 100 }, { allowance: 104 }]) {
    const app = scenario(initial);
    await assert.rejects(app.submit());
    assert.ok(!app.calls.includes('eth_sendTransaction'));
  }
  const app = scenario();
  await assert.rejects(executeApprovedSwap({ ...app.args, confirmed: false }), /confirmation/);
  await assert.rejects(executeApprovedSwap({ ...app.args, quote: { ...app.args.quote, expiresAt: 0 } }), /expired/);
  assert.ok(!app.calls.includes('eth_sendTransaction'));
});

test('a wallet timeout persists as unresolved and can be reconciled against the externally recovered hash', async () => {
  const app = scenario({ sendError: new Error('connection reset after wallet signing') });
  const submission = await app.submit();
  assert.equal(submission.status, 'unresolved');
  assert.equal((await reconcileSwap({ provider: app.provider, submission })).status, 'unresolved');
  assert.equal((await reconcileSwap({ provider: app.provider, submission, transactionHash: hash })).status, 'confirmed');
  await assert.rejects(app.submit(), /already reserved/);
  assert.equal(app.calls.filter((c) => c === 'eth_sendTransaction').length, 1);
});

test('wallet rejection and onchain revert have distinct outcomes', async () => {
  const decline = scenario({ sendError: Object.assign(new Error('rejected'), { code: 4001 }) });
  assert.equal((await decline.submit()).status, 'declined');
  const app = scenario({ receipt: { status: '0x0', logs: [] } });
  const submission = await app.submit();
  assert.equal((await reconcileSwap({ provider: app.provider, submission })).status, 'reverted');
});

test('requires the approved transaction and exact canonical USDC delivery to the expected account', async () => {
  for (const initial of [
    { receipt: { from: '0x0' } }, { tx: { input: '0xabcd' } }, { tx: { value: '0xff' } },
    { tx: { blockHash: hash } }, { log: { address: BASE_UNISWAP.tokenIn } },
    { log: { data: word(999999) } }, { log: { removed: true } },
    { log: { topics: [] } }, { receipt: { logs: [] } },
  ]) {
    const app = scenario(initial);
    const submission = await app.submit();
    await assert.rejects(reconcileSwap({ provider: app.provider, submission }));
  }
});
