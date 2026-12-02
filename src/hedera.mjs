import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const HEDERA_USDC = '0.0.429274';
const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';
const VALIDITY_SECONDS = 120;
const digest = value => createHash('sha256').update(value).digest('hex');
const encode = text => Buffer.from(text, 'utf8').toString('base64');

function accountId(value) {
  if (typeof value !== 'string' || !/^0\.0\.[1-9]\d{0,17}$/.test(value)) throw new Error('Expected numeric Hedera testnet account or topic ID');
  return value;
}

function approvedTerms({ invoiceId, approvalHash, recipient, amountMicro }, payer, topicId) {
  if (typeof invoiceId !== 'string' || !invoiceId.length || invoiceId.length > 256) throw new Error('Invalid invoice ID');
  if (typeof approvalHash !== 'string' || !/^(?:0x)?[a-f\d]{64}$/i.test(approvalHash)) throw new Error('Invalid approval digest');
  const amount = String(amountMicro);
  if (!/^[1-9]\d{0,15}$/.test(amount) || !Number.isSafeInteger(Number(amount))) throw new Error('Invalid micro-USDC amount');
  if (accountId(recipient) === payer) throw new Error('Treasury cannot pay itself');
  const terms = { network: 'testnet', token: HEDERA_USDC, invoiceId, approvalHash: approvalHash.replace(/^0x/i, '').toLowerCase(), payer, recipient, amount, topicId };
  return { ...terms, memo: `dallo:v1:${digest(JSON.stringify(terms))}` };
}

function mirrorId(id) {
  const match = /^(0\.0\.[1-9]\d*)@(\d+)\.(\d{9})$/.exec(id);
  if (!match) throw new Error('Invalid Hedera transaction ID');
  return `${match[1]}-${match[2]}-${match[3]}`;
}

async function mirrorRead(path, fetchFn = fetch) {
  const response = await fetchFn(`${MIRROR}${path}`, { signal: AbortSignal.timeout(7000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Hedera mirror HTTP ${response.status}`);
  return response.json();
}

async function lookup(id, read) {
  const normalized = mirrorId(id);
  const body = await read(`/transactions/${normalized}?nonce=0&scheduled=false`);
  if (!body) return null;
  if (!Array.isArray(body.transactions)) throw new Error('Unexpected Hedera mirror response');
  const records = body.transactions.filter(row => row.transaction_id === normalized && row.nonce === 0 && row.scheduled === false);
  return records.find(row => row.result === 'SUCCESS') || records.find(row => row.result !== 'DUPLICATE_TRANSACTION') || null;
}

function auditMessage(terms, paymentId, timestamp) {
  return JSON.stringify({ schema: 'dallopay.settlement.v1', invoiceCommitment: terms.memo.slice(9), approvalHash: terms.approvalHash,
    transferId: paymentId, consensusTimestamp: timestamp, token: terms.token, amountMicro: terms.amount, recipient: terms.recipient });
}

function verifyTransfer(row, terms) {
  if (row.name !== 'CRYPTOTRANSFER' || row.memo_base64 !== encode(terms.memo)) throw new Error('Transfer type or commitment mismatch');
  const entries = row.token_transfers || [];
  const amount = Number(terms.amount);
  const contains = (account, units) => entries.some(x => x.token_id === terms.token && x.account === account && x.amount === units);
  if (entries.length !== 2 || !contains(terms.payer, -amount) || !contains(terms.recipient, amount)) throw new Error('Token transfer legs mismatch');
  return { consensusTimestamp: row.consensus_timestamp };
}

async function verifyAudit(row, terms, message, read) {
  if (row.name !== 'CONSENSUSSUBMITMESSAGE' || row.entity_id !== terms.topicId) throw new Error('Audit topic mismatch');
  const detail = await read(`/topics/messages/${row.consensus_timestamp}`);
  if (!detail || detail.payer_account_id !== terms.payer || detail.topic_id !== terms.topicId || detail.message !== encode(message)
      || detail.consensus_timestamp !== row.consensus_timestamp || !Number.isSafeInteger(detail.sequence_number) || detail.sequence_number < 1) throw new Error('Audit message awaiting verification');
  return { consensusTimestamp: row.consensus_timestamp, sequenceNumber: detail.sequence_number, topicId: terms.topicId,
    mirrorUrl: `${MIRROR}/topics/${terms.topicId}/messages/${detail.sequence_number}` };
}

// SDK transaction IDs are journaled by invoice before either side effect. All retries use that same ID.
export async function createSettlementJournal({ payer, topicId, journalDir, newId, publish, read = mirrorRead, now = Date.now, closeClient = () => {} }) {
  accountId(payer);
  accountId(topicId);
  if (!journalDir) throw new Error('Configure a persistent Hedera journal directory');
  mkdirSync(journalDir, { recursive: true, mode: 0o700 });
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(journalDir, 'hedera-testnet.sqlite'));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS operations(invoice TEXT, phase TEXT, commitment TEXT NOT NULL, tx TEXT UNIQUE NOT NULL,
    evidence TEXT, PRIMARY KEY(invoice,phase))`);
  const find = db.prepare('SELECT * FROM operations WHERE invoice=? AND phase=?');
  const insert = db.prepare('INSERT INTO operations (invoice,phase,commitment,tx) VALUES (?,?,?,?) ON CONFLICT(invoice,phase) DO NOTHING');
  const save = db.prepare('UPDATE operations SET evidence=? WHERE invoice=? AND phase=? AND evidence IS NULL');

  async function perform(terms, phase, message) {
    const key = [terms.invoiceId, phase];
    let op = find.get(...key);
    if (!op) {
      insert.run(...key, terms.memo, newId());
      op = find.get(...key);
    }
    if (op.commitment !== terms.memo) throw new Error('Invoice was already bound to different approved terms');
    if (op.evidence) return JSON.parse(op.evidence);
    const id = op.tx;
    const pending = reason => ({ status: 'pending', transactionId: id, reason });
    let row;
    try { row = await lookup(id, read); } catch { return pending('mirror-unavailable'); }
    if (!row) {
      const startsAt = Number(id.split('@')[1]);
      if (now() / 1000 >= startsAt + VALIDITY_SECONDS) return pending('expired-id-reconcile-only');
      try { await publish({ phase, id, terms, message }); } catch { /* Submission may have reached consensus. Always query the reserved ID. */ }
      try { row = await lookup(id, read); } catch { return pending('mirror-unavailable'); }
      if (!row) return pending('awaiting-consensus-record');
    }
    let outcome;
    if (row.result === 'SUCCESS') {
      if (!/^\d+\.\d{9}$/.test(row.consensus_timestamp)) return pending('unverified-consensus-time');
      try {
        const evidence = phase === 'payment' ? verifyTransfer(row, terms) : await verifyAudit(row, terms, message, read);
        outcome = { status: 'confirmed', transactionId: id, ...evidence };
      } catch { return pending('record-needs-verification'); }
    } else {
      if (!/^[A-Z][A-Z_0-9]+$/.test(row.result ?? '')) return pending('unverified-result');
      outcome = { status: 'failed', transactionId: id, reason: row.result };
    }
    save.run(JSON.stringify(outcome), ...key);
    return JSON.parse(find.get(...key).evidence);
  }

  return {
    async settle(invoice) {
      const terms = approvedTerms(invoice, payer, topicId);
      const payment = await perform(terms, 'payment');
      const result = { ...payment, network: 'hedera-testnet', tokenId: terms.token, memo: terms.memo,
        explorerUrl: `https://hashscan.io/testnet/transaction/${mirrorId(payment.transactionId)}`, auditStatus: 'pending' };
      if (payment.status !== 'confirmed') return result;
      const audit = await perform(terms, 'audit', auditMessage(terms, payment.transactionId, payment.consensusTimestamp));
      return { ...result, auditStatus: audit.status, audit };
    },
    close() { try { db.close(); } finally { closeClient(); } },
  };
}

export function buildHederaTransaction(sdk, { phase, id, terms, message }) {
  let tx;
  if (phase === 'payment') {
    const units = Number(terms.amount);
    tx = new sdk.TransferTransaction().addTokenTransfer(HEDERA_USDC, terms.payer, -units)
      .addTokenTransfer(HEDERA_USDC, terms.recipient, units).setTransactionMemo(terms.memo);
  } else if (phase === 'audit') {
    tx = new sdk.TopicMessageSubmitTransaction().setTopicId(terms.topicId).setMessage(message).setMaxChunks(1);
  } else throw new Error('Unexpected settlement phase');
  return tx.setTransactionId(sdk.TransactionId.fromString(id)).setRegenerateTransactionId(false)
    .setTransactionValidDuration(VALIDITY_SECONDS).setMaxTransactionFee(new sdk.Hbar(1)).setMaxAttempts(2).setGrpcDeadline(5000);
}

export async function createHederaTestnet({ payer, privateKey, topicId, journalDir }) {
  accountId(payer);
  accountId(topicId);
  let sdk;
  try { sdk = await import('@hashgraph/sdk'); } catch { throw new Error('Install the optional @hashgraph/sdk dependency to use Hedera testnet'); }
  if (typeof privateKey !== 'string' || !privateKey.trim()) throw new Error('Configure a testnet operator private key');
  // Accept DER hex or an explicitly typed raw private key from the Hedera portal.
  const parseKey = privateKey.startsWith('ecdsa:') ? sdk.PrivateKey.fromStringECDSA(privateKey.slice(6))
    : privateKey.startsWith('ed25519:') ? sdk.PrivateKey.fromStringED25519(privateKey.slice(8)) : sdk.PrivateKey.fromStringDer(privateKey);
  const operator = sdk.AccountId.fromString(payer);
  const client = sdk.Client.forTestnet().setOperator(operator, parseKey).setDefaultRegenerateTransactionId(false).setRequestTimeout(12000);
  try {
    return await createSettlementJournal({ payer, topicId, journalDir, newId: () => sdk.TransactionId.generate(operator).toString(),
      publish: async operation => { await buildHederaTransaction(sdk, operation).execute(client, 12000); }, closeClient: () => client.close() });
  } catch (error) { client.close(); throw error; }
}

// Read-only connectivity check, suitable for a judge without a funded account.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = await mirrorRead(`/tokens/${HEDERA_USDC}`);
  if (!token || token.token_id !== HEDERA_USDC || token.symbol !== 'USDC' || Number(token.decimals) !== 6 || token.deleted !== false) {
    throw new Error('Could not verify the expected Circle testnet token');
  }
  console.log(JSON.stringify({ network: 'hedera-testnet', token: token.token_id, symbol: token.symbol, decimals: Number(token.decimals), source: `${MIRROR}/tokens/${HEDERA_USDC}` }, null, 2));
}
