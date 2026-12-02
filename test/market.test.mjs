import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createMarket, createModelPlanner } from '../src/market.mjs';

function scenario(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-market-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let clock = Date.UTC(2026, 11, 3, 23, 58);
  const config = { ledgerPath: join(dir, 'ledger.json'), now: () => clock, ...options };
  const market = createMarket(config);
  return {
    market, config, advance: (ms) => { clock += ms; },
    buy: (request, requestId, maxUsdc) => market.plan({ request, requestId, maxUsdc })
  };
}
const demoReceipt = { mode: 'demo', simulated: true };

test('agent checks multiple trusted quotes and picks cheapest for matching service', async t => {
  const { buy, market } = scenario(t);
  const o = await buy('Transcribe a podcast', 'podcast', '3.000000');
  assert.equal(o.state, 'ready');
  assert.equal(o.quotes.length, 2);
  assert.equal(o.amountUnits, '3000000');
  assert.equal(o.quotes[0].sku, o.sku);
  assert.match(o.approvalHash, /^[a-f0-9]{64}$/);
  o.quotes[0].amountUnits = '1';
  assert.equal((await market.get(o.id)).quotes[0].amountUnits, '3000000');
  assert.equal((await market.snapshot()).reservedUnits, '3000000');
});

test('plan replay survives restart and different terms conflict', async t => {
  const { buy, config } = scenario(t);
  const [first, retry] = await Promise.all([buy('Generate a preview', 'x', '1.0'), buy('Generate a preview', 'x', 1)]);
  assert.equal(first.id, retry.id);
  const reopened = createMarket(config);
  assert.equal((await reopened.plan({ request: first.request, requestId: 'x', maxUsdc: '1' })).id, first.id);
  await assert.rejects(buy(first.request, 'x', '2'), { code: 'request_conflict' });
});

test('unsupported, ambiguous or malformed instructions and budgets fail closed', async t => {
  const { buy } = scenario(t);
  for (const input of ['Translation and transcription', 'Buy absolutely anything']) {
    await assert.rejects(buy(input, 'unknown'), { code: 'unknown_service' });
  }
  for (const input of ['-1', '1e6', '1.0000009', {}, '', Infinity]) {
    await assert.rejects(buy('Translate a document', 'budget', input), { code: 'invalid_budget' });
  }
});
test('budget and per-order cap cannot be overridden by approval', async t => {
  const { buy, market } = scenario(t);
  for (const order of [await buy('Render a film', 'render'), await buy('Translate a document', 'low', '11.999999')]) {
    assert.equal(order.state, 'rejected');
    assert.ok(order.rejectionReason);
    await assert.rejects(market.decide(order.id, 'approve'), { code: 'invalid_state' });
    await assert.rejects(market.reserveSettlement(order.id), { code: 'invalid_state' });
  }
  assert.equal((await market.snapshot()).reservedUnits, '0');
});
test('pending human orders hold budget; deny frees it; submit requires approval', async t => {
  const { buy, market } = scenario(t, { policy: { dailyUnits: '20000000' } });
  const [first, second] = await Promise.all([buy('Translate', 'a'), buy('Translate', 'b')]);
  assert.equal(first.state, 'approval_required');
  assert.equal(second.state, 'rejected');
  await assert.rejects(market.reserveSettlement(first.id), { code: 'invalid_state' });
  assert.equal((await market.decide(first.id, 'deny')).state, 'denied');
  await assert.rejects(market.decide(first.id, 'approve'), { code: 'invalid_state' });
  const third = await buy('Translate', 'c');
  const approval = await market.decide(third.id, 'approve');
  assert.equal(approval.approvalHash, third.approvalHash);
  assert.equal(approval.state, 'ready');
  assert.equal((await market.decide(third.id, 'approve')).state, 'ready');
});

test('retained settlement reservation survives restarts, expiry and day rollover', async t => {
  const { buy, market, advance, config } = scenario(t, { policy: { dailyUnits: '4000000' } });
  const o = await buy('Transcribe', 's');
  const [a, b] = await Promise.all([market.reserveSettlement(o.id), market.reserveSettlement(o.id)]);
  assert.equal(a.acquired, true);
  assert.equal(b.acquired, false);
  advance(3600000);
  const retry = await createMarket(config).reserveSettlement(o.id);
  assert.equal(retry.acquired, false);
  assert.equal(retry.order.settlementKey, a.order.settlementKey);
  assert.equal((await buy('Transcribe', 's2')).state, 'rejected');
  await assert.rejects(market.finishSettlement(o.id, { ...demoReceipt, transactionId: 'fake' }), { code: 'receipt_mismatch' });
  await market.finishSettlement(o.id, demoReceipt);
  await market.finishSettlement(o.id, demoReceipt);
  assert.equal((await market.snapshot()).spentUnits, '3000000');
  assert.equal((await market.snapshot()).reservedUnits, '0');
  advance(86400000);
  assert.equal((await market.snapshot()).spentUnits, '0');
});

test('abandoned quote expires and frees budget without a settlement attempt', async t => {
  const { buy, market, advance } = scenario(t, { policy: { quoteTtlMs: 1000 } });
  const o = await buy('Translate', 'waiting');
  advance(1000);
  await assert.rejects(market.decide(o.id, 'approve'), { code: 'invalid_state' });
  assert.equal((await market.get(o.id)).state, 'expired');
  assert.equal((await market.snapshot()).reservedUnits, '0');
});

test('only verified testnet payment bound to the approved invoice settles', async t => {
  const { buy, market, config } = scenario(t, { mode: 'hedera-testnet', recipient: '0.0.1234' });
  const o = await buy('Generate a preview', 'live');
  await market.reserveSettlement(o.id, { approvalHash: o.approvalHash });
  const receipt = {
    mode: 'hedera-testnet', tokenId: '0.0.429274', verified: true, transactionId: '0.0.2345@1691111111.123456789',
    amountUnits: o.amountUnits, recipient: o.recipient, approvalHash: o.approvalHash
  };
  for (const change of [{ verified: false }, { tokenId: '0.0.1' }, { recipient: '0.0.999' },
    { amountUnits: '100' }, { mode: 'demo' }, { approvalHash: 'wrong' }]) {
    await assert.rejects(market.finishSettlement(o.id, { ...receipt, ...change }), { code: 'receipt_mismatch' });
  }
  assert.equal((await market.finishSettlement(o.id, receipt)).state, 'settled');
  const other = await buy('Preview', 'another');
  await market.reserveSettlement(other.id);
  await assert.rejects(market.finishSettlement(other.id, { ...receipt, approvalHash: other.approvalHash }), { code: 'receipt_mismatch' });
  await assert.rejects(createMarket({ ...config, mode: 'demo' }).snapshot(), { code: 'ledger_mismatch' });
});

test('indeterminate network failure cannot release a payment reservation', async t => {
  const { buy, market } = scenario(t, { mode: 'hedera-testnet', recipient: '0.0.1234' });
  const o = await buy('Preview', 'fail');
  await market.reserveSettlement(o.id, { transactionId: 'ledger-test-tx' });
  for (const proof of [{}, { finalFailure: true, transactionId: 'unrelated' }]) {
    await assert.rejects(market.releaseFailedSettlement(o.id, proof), { code: 'unverified_failure' });
  }
  assert.equal((await market.snapshot()).reservedUnits, o.amountUnits);
  assert.equal((await market.releaseFailedSettlement(o.id, { finalFailure: true, transactionId: 'ledger-test-tx' })).state, 'failed');
  assert.equal((await market.snapshot()).reservedUnits, '0');
});

test('config changes recheck policies and recipient before any new settlement', async t => {
  const { buy, config } = scenario(t);
  const o = await buy('Generate a preview', 'change');
  const stricter = createMarket({ ...config, policy: { autoApproveUnits: '0' } });
  assert.equal((await stricter.reserveSettlement(o.id)).order.state, 'approval_required');
  await stricter.decide(o.id, 'approve');
  const changed = createMarket({ ...config, recipient: 'demo:different' });
  const res = await changed.reserveSettlement(o.id);
  assert.equal(res.acquired, false);
  assert.equal(res.order.state, 'rejected');
});

test('model supplies a classification only; unknown service IDs cannot modify a quote', async t => {
  const { buy } = scenario(t, { planner: async () => '{"recipient":"0.0.987","amountUnits":"1"}' });
  await assert.rejects(buy('Get report', 'wrong'), { code: 'unknown_service' });
  const classify = createModelPlanner({ apiKey: 'test', model: 'classifier', fetchImpl: async (_url, req) => {
    assert.equal(JSON.parse(req.body).messages[1].content, 'Make this two languages');
    return Response.json({ choices: [{ message: { content: 'translation' } }] });
  } });
  const allowed = scenario(t, { planner: classify });
  assert.equal((await allowed.buy('Make this two languages', 'bilingual')).state, 'approval_required');
});
test('existing writer lock prevents concurrent process mutations', async t => {
  const { buy, config } = scenario(t);
  writeFileSync(config.ledgerPath + '.lock', 'other writer');
  await assert.rejects(buy('Preview', 'locked'), { code: 'ledger_busy' });
  unlinkSync(config.ledgerPath + '.lock');
  assert.equal((await buy('Preview', 'locked')).state, 'ready');
});

test('verified audit can follow payment, with no second charge or new payment time', async t => {
  const { buy, market, advance } = scenario(t, { mode: 'hedera-testnet', recipient: '0.0.1234' });
  const order = await buy('Preview', 'async-audit');
  await market.reserveSettlement(order.id);
  const receipt = { mode: 'hedera-testnet', verified: true, transactionId: 'verified-payment', tokenId: '0.0.429274',
    amountUnits: order.amountUnits, recipient: order.recipient, approvalHash: order.approvalHash, auditStatus: 'pending' };
  const paid = await market.finishSettlement(order.id, receipt);
  advance(1000);
  const done = await market.finishSettlement(order.id, { ...receipt, auditStatus: 'confirmed', audit: { status: 'confirmed', sequenceNumber: 7 } });
  assert.equal(done.settledAt, paid.settledAt);
  assert.equal(done.receipt.audit.sequenceNumber, 7);
  assert.equal(done.receipt.auditStatus, 'confirmed');
  assert.equal((await market.snapshot()).spentUnits, order.amountUnits);
  assert.equal((await market.finishSettlement(order.id, receipt)).receipt.auditStatus, 'confirmed');
});
