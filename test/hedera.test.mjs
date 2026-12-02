import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildHederaTransaction, createSettlementJournal, HEDERA_USDC } from '../src/hedera.mjs';

const payer = '0.0.12345';
const topicId = '0.0.99999';
const invoice = { invoiceId: 'job:pdf/text:01', approvalHash: 'ab'.repeat(32), recipient: '0.0.45678', amountMicro: '1250000' };
const encoded = x => Buffer.from(x).toString('base64');

async function fixture(t) {
  const journalDir = mkdtempSync(join(tmpdir(), 'dallo-hts-'));
  const clients = [];
  const records = new Map();
  const sends = [];
  let next = 0;
  const state = { time: 1_800_000_000_000, hold: new Set(), edit: record => record };
  function store({ phase, id, terms, message }) {
    const normalized = id.replace('@', '-').replace(/\.(\d{9})$/, '-$1');
    const timestamp = `1800000001.${phase === 'audit' ? '000000002' : '000000001'}`;
    const record = { transaction_id: normalized, scheduled: false, nonce: 0, consensus_timestamp: timestamp, result: 'SUCCESS' };
    if (phase === 'payment') {
      Object.assign(record, { name: 'CRYPTOTRANSFER', memo_base64: encoded(terms.memo), token_transfers: [
        { account: payer, token_id: HEDERA_USDC, amount: -Number(terms.amount) },
        { account: terms.recipient, token_id: HEDERA_USDC, amount: Number(terms.amount) },
      ] });
    } else {
      Object.assign(record, { name: 'CONSENSUSSUBMITMESSAGE', entity_id: topicId });
      records.set(`/topics/messages/${timestamp}`, state.edit({ payer_account_id: payer, topic_id: topicId, message: encoded(message), consensus_timestamp: timestamp, sequence_number: 17 }));
    }
    records.set(`/transactions/${normalized}?nonce=0&scheduled=false`, { transactions: [state.edit(record)] });
  }
  async function open() {
    const client = await createSettlementJournal({ payer, topicId, journalDir, now: () => state.time,
      newId: () => `${payer}@1800000000.${String(++next).padStart(9, '0')}`,
      read: async path => records.get(path) || null,
      publish: async operation => { sends.push(operation); if (!state.hold.has(operation.phase)) store(operation); },
    });
    clients.push(client);
    return client;
  }
  t.after(() => { for (const c of clients) c.close(); rmSync(journalDir, { recursive: true, force: true }); });
  return { client: await open(), open, records, sends, state, store };
}

test('HTS settlement and HCS proof bind the approval, amount, recipient and transfer timestamp', async t => {
  const f = await fixture(t);
  const result = await f.client.settle(invoice);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.auditStatus, 'confirmed');
  assert.equal(result.audit.sequenceNumber, 17);
  const payload = JSON.parse(f.sends[1].message);
  assert.equal(payload.approvalHash, invoice.approvalHash);
  assert.equal(payload.invoiceCommitment, result.memo.slice(9));
  assert.equal(payload.transferId, result.transactionId);
  assert.equal(payload.amountMicro, invoice.amountMicro);
  assert.equal(payload.recipient, invoice.recipient);
  assert.deepEqual(await (await f.open()).settle(invoice), result);
  assert.equal(f.sends.length, 2);
  await assert.rejects(f.client.settle({ ...invoice, amountMicro: '1' }), /different approved terms/);
  await assert.rejects(f.client.settle({ ...invoice, approvalHash: 'ef'.repeat(32) }), /different approved terms/);
});

test('simultaneous requests from independent connections use one payment ID', async t => {
  const f = await fixture(t);
  const other = await f.open();
  f.state.hold.add('payment');
  const [a, b] = await Promise.all([f.client.settle(invoice), other.settle(invoice)]);
  assert.equal(a.transactionId, b.transactionId);
  assert.equal(new Set(f.sends.map(s => s.id)).size, 1);
  f.store(f.sends[0]);
  const resumed = await other.settle(invoice);
  assert.equal(resumed.status, 'confirmed');
  assert.equal(f.sends.filter(s => s.phase === 'payment').length, 2);
});

test('an expired unindexed ID remains reserved and a late indexed transfer reconciles', async t => {
  const f = await fixture(t);
  f.state.hold.add('payment');
  const first = await f.client.settle(invoice);
  f.state.time += 130000;
  const other = await f.open();
  const waiting = await other.settle(invoice);
  assert.equal(first.transactionId, waiting.transactionId);
  assert.equal(waiting.reason, 'expired-id-reconcile-only');
  assert.equal(f.sends.length, 1);
  f.store(f.sends[0]);
  assert.equal((await other.settle(invoice)).status, 'confirmed');
  assert.equal(f.sends.filter(s => s.phase === 'payment').length, 1);
});

for (const field of ['recipient', 'token', 'amount', 'payer', 'memo', 'type']) {
  test(`mirror success with incorrect ${field} cannot confirm payment`, async t => {
    const f = await fixture(t);
    f.state.edit = row => {
      if (field === 'recipient') row.token_transfers[1].account = '0.0.3';
      if (field === 'token') row.token_transfers[0].token_id = '0.0.4';
      if (field === 'amount') row.token_transfers[1].amount -= 1;
      if (field === 'payer') row.token_transfers[0].account = '0.0.6';
      if (field === 'memo') row.memo_base64 = encoded('other invoice');
      if (field === 'type') row.name = 'CONTRACTCALL';
      return row;
    };
    const r = await f.client.settle(invoice);
    assert.equal(r.status, 'pending');
    assert.equal(r.reason, 'record-needs-verification');
    assert.equal(f.sends.length, 1);
  });
}

test('audit failure or indexing delay never initiates a second payment', async t => {
  const f = await fixture(t);
  f.state.hold.add('audit');
  const r = await f.client.settle(invoice);
  assert.equal(r.status, 'confirmed');
  assert.equal(r.auditStatus, 'pending');
  f.state.hold.clear();
  f.state.edit = row => { if (row.message) row.message = encoded('incorrect invoice'); return row; };
  const mismatch = await (await f.open()).settle(invoice);
  assert.equal(mismatch.auditStatus, 'pending');
  assert.equal(mismatch.audit.reason, 'record-needs-verification');
  f.state.edit = row => row;
  f.store(f.sends.at(-1));
  assert.equal((await f.client.settle(invoice)).auditStatus, 'confirmed');
  assert.deepEqual(f.sends.map(s => s.phase), ['payment', 'audit', 'audit']);
  assert.equal(f.sends[1].id, f.sends[2].id);
});

test('consensus rejection is recorded with no audit and no fresh payment ID', async t => {
  const f = await fixture(t);
  f.state.edit = row => ({ ...row, result: 'INSUFFICIENT_TOKEN_BALANCE' });
  const failed = await f.client.settle(invoice);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.reason, 'INSUFFICIENT_TOKEN_BALANCE');
  assert.deepEqual(await f.client.settle(invoice), failed);
  assert.equal(f.sends.length, 1);
});

test('invalid invoice data cannot reach the SDK submit path', async t => {
  const f = await fixture(t);
  for (const change of [{ approvalHash: '' }, { recipient: payer }, { amountMicro: '-3' }, { amountMicro: '1.5' }, { amountMicro: '9999999999999999' }]) {
    await assert.rejects(f.client.settle({ ...invoice, ...change }));
  }
  assert.equal(f.sends.length, 0);
});

test('pinned SDK constructs and serializes fixed-ID HTS and HCS payloads offline', async t => {
  let sdk;
  try { sdk = await import('@hashgraph/sdk'); } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    t.skip('optional Hedera SDK unavailable'); return;
  }
  const id = sdk.TransactionId.generate(sdk.AccountId.fromString(payer)).toString();
  const terms = { payer, topicId, recipient: invoice.recipient, amount: invoice.amountMicro, memo: 'dallo:v1:example' };
  for (const phase of ['payment', 'audit']) {
    const tx = buildHederaTransaction(sdk, { phase, id, terms, message: 'audit example' });
    tx.setNodeAccountIds([sdk.AccountId.fromString('0.0.3')]).freeze();
    const decoded = sdk.Transaction.fromBytes(tx.toBytes());
    assert.equal(decoded.transactionId.toString(), id);
    assert.equal(tx.regenerateTransactionId, false);
    assert.equal(phase === 'payment' ? decoded.transactionMemo : decoded.topicId.toString(), phase === 'payment' ? terms.memo : topicId);
  }
});
