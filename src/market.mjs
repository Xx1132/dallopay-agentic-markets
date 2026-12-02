import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const services = {
  transcription: /\b(transcri\w*|podcast|caption\w*)\b/i,
  translation: /\b(translat\w*|locali[sz]\w*)\b/i,
  preview: /\b(previews?|thumbnails?)\b/i,
  render: /\b(render\w*|films?)\b/i
};
const listings = [
  ['transcription', 'Ink Studio', 3], ['transcription', 'Signal Works', 4.5],
  ['translation', 'Atlas Language', 12], ['translation', 'Relay Studio', 15],
  ['preview', 'Frame Lab', 1], ['preview', 'Pixel Office', 2],
  ['render', 'Render House', 35], ['render', 'Scene Works', 48]
];
const basePolicy = {
  autoApproveUnits: '5000000', perOrderUnits: '25000000',
  dailyUnits: '40000000', quoteTtlMs: 15 * 60 * 1000
};
const accountId = /^0\.0\.[1-9]\d*$/;
const pending = new Set(['ready', 'approval_required', 'settling']);
const expirable = new Set(['ready', 'approval_required']);
const sha256 = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso = (ms) => new Date(ms).toISOString();
const fail = (code, message, status = 400) => {
  throw Object.assign(new Error(message), { code, status });
};
function units(value, name, allowZero = false) {
  if (typeof value !== 'string' || !/^\d{1,30}$/.test(value) || (!allowZero && BigInt(value) === 0n)) {
    fail('invalid_amount', name + ' must be a positive integer in micro-USDC');
  }
  return BigInt(value).toString();
}
function decimalToUnits(value) {
  if (value === undefined || value === null) return null;
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{1,18}(\.\d{1,6})?$/.test(String(value))) {
    fail('invalid_budget', 'Provide a nonnegative USDC budget with up to six decimal places');
  }
  const [whole, fraction = ''] = String(value).split('.');
  return (BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'))).toString();
}

// The optional model has one capability: classify a buyer's text into a service.
// Only the local catalog can set prices or recipients. No signing tool is exposed.
export function createModelPlanner({ url = 'https://api.openai.com/v1/chat/completions', apiKey, model, fetchImpl = fetch }) {
  if (!apiKey || !model) fail('invalid_planner', 'Model and credentials are required');
  return async ({ request, services: options }) => {
    const reply = await fetchImpl(url, {
      method: 'POST', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model, messages: [
          { role: 'system', content: 'Classify the requested purchase. Respond with just one service ID from ' + options.join(', ') + ' or unknown.' },
          { role: 'user', content: request }
        ]
      })
    });
    if (!reply.ok) fail('planner_unavailable', 'Model service could not classify this request', 502);
    const data = await reply.json();
    return data.choices?.[0]?.message?.content?.trim();
  };
}

function validatePolicy(input) {
  const p = { ...basePolicy, ...input };
  for (const name of ['autoApproveUnits', 'perOrderUnits', 'dailyUnits']) p[name] = units(p[name], name, true);
  if (BigInt(p.autoApproveUnits) > BigInt(p.perOrderUnits) || !Number.isSafeInteger(p.quoteTtlMs) || p.quoteTtlMs <= 0) {
    fail('invalid_policy', 'Check approval threshold, spend limits and quote lifetime');
  }
  return p;
}
function makeCatalog(input, mode, recipient) {
  if (!input && mode === 'hedera-testnet' && !accountId.test(recipient ?? '')) {
    fail('invalid_recipient', 'Configure the trusted merchant testnet account');
  }
  const items = input ?? listings.map(([service, merchant, amount]) => ({
    sku: service + '-' + merchant.toLowerCase().replaceAll(' ', '-'), merchant, service,
    recipient: recipient ?? ('demo:' + merchant.toLowerCase().replaceAll(' ', '-')),
    amountUnits: decimalToUnits(amount)
  }));
  const skus = new Set();
  if (!Array.isArray(items) || !items.length) fail('invalid_catalog', 'Configure at least one listing');
  return items.map(({ sku, merchant, service, recipient, amountUnits }) => {
    if (!sku || skus.has(sku) || !merchant || !Object.hasOwn(services, service) || !recipient ||
        (mode === 'hedera-testnet' && !accountId.test(recipient))) fail('invalid_catalog', 'Invalid or repeated trusted listing');
    skus.add(sku);
    return { sku, merchant, service, recipient, amountUnits: units(amountUnits, 'listing amount') };
  });
}
function note(order, state, at, detail) {
  order.state = state;
  order.events.push({ state, at: iso(at), detail });
}
function usage(orders, time, omit) {
  const day = iso(time).slice(0, 10);
  let spent = 0n, reserved = 0n;
  for (const order of orders) {
    if (order.id === omit) continue;
    if (pending.has(order.state)) reserved += BigInt(order.amountUnits);
    if (order.state === 'settled' && order.settledAt.slice(0, 10) === day) spent += BigInt(order.amountUnits);
  }
  return { spent, reserved };
}

// Each mutation and expiry sweep is synchronous inside a short exclusive lock.
// Concurrent worker processes fail closed. In case of process death holding the
// lock, an operator may remove .lock only after confirming no writer is alive.
function makeLedger(ledgerPath, mode, clock) {
  const file = resolve(ledgerPath);
  mkdirSync(dirname(file), { recursive: true });
  return (action) => {
    let lock;
    try { lock = openSync(file + '.lock', 'wx', 0o600); } catch (error) {
      if (error.code === 'EEXIST') fail('ledger_busy', 'Ledger has another writer. Retry after it completes.', 503);
      throw error;
    }
    try {
      const ledger = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { version: 1, mode, orders: [] };
      if (ledger.mode !== mode || ledger.version !== 1 || !Array.isArray(ledger.orders)) {
        fail('ledger_mismatch', 'Ledger version or network mode does not match', 409);
      }
      const time = Number(clock());
      const before = JSON.stringify(ledger);
      for (const order of ledger.orders) {
        if (expirable.has(order.state) && Date.parse(order.expiresAt) <= time) note(order, 'expired', time, 'Purchase quote expired');
      }
      const result = action(ledger.orders, time);
      const json = JSON.stringify(ledger);
      if (json !== before) {
        const temp = file + '.' + randomUUID() + '.tmp';
        try {
          const fd = openSync(temp, 'wx', 0o600);
          try { writeFileSync(fd, json); fsyncSync(fd); } finally { closeSync(fd); }
          renameSync(temp, file);
          if (process.platform !== 'win32') {
            const dir = openSync(dirname(file), 'r');
            try { fsyncSync(dir); } finally { closeSync(dir); }
          }
        } finally { if (existsSync(temp)) unlinkSync(temp); }
      }
      return structuredClone(result);
    } finally { try { closeSync(lock); } finally { unlinkSync(file + '.lock'); } }
  };
}

export function createMarket({ ledgerPath, mode = 'demo', now = Date.now, policy: inputPolicy, catalog: inputCatalog, recipient, planner } = {}) {
  if (!ledgerPath || !['demo', 'hedera-testnet'].includes(mode)) fail('invalid_market', 'Select a ledger path and supported network');
  const catalog = makeCatalog(inputCatalog, mode, recipient);
  const policy = validatePolicy(inputPolicy);
  const transact = makeLedger(ledgerPath, mode, now);
  const getOrder = (orders, id) => orders.find(o => o.id === id) ?? fail('unknown_order', 'Order not found', 404);
  const existing = (orders, requestId, request, maxUnits) => {
    const order = orders.find(o => o.requestId === requestId);
    if (order && (order.request !== request || order.maxUnits !== maxUnits)) fail('request_conflict', 'Request ID already used with different terms', 409);
    return order;
  };
  function rejection(order, orders, time) {
    const amount = BigInt(order.amountUnits);
    const listing = catalog.find(item => item.sku === order.sku);
    if (!listing || listing.recipient !== order.recipient || listing.merchant !== order.merchant) return 'Merchant or recipient is outside the allowlist';
    if (order.maxUnits !== null && amount > BigInt(order.maxUnits)) return 'Price exceeds the buyer budget';
    if (amount > BigInt(policy.perOrderUnits)) return 'Per-order spend limit exceeded';
    const { spent, reserved } = usage(orders, time, order.id);
    if (spent + reserved + amount > BigInt(policy.dailyUnits)) return 'Daily spend limit exceeded including open reservations';
    return null;
  }
  return {
    async snapshot() {
      return transact((orders, time) => {
        const { spent, reserved } = usage(orders, time);
        return { orders: [...orders].reverse(), mode, policy, catalog, spentUnits: spent.toString(), reservedUnits: reserved.toString() };
      });
    },
    async get(id) { return transact(orders => getOrder(orders, id)); },
    async plan({ request, requestId, maxUsdc } = {}) {
      if (typeof request !== 'string' || !request.trim() || request.length > 1000 ||
          typeof requestId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(requestId)) {
        fail('invalid_request', 'Supply purchase instructions and a stable request ID');
      }
      request = request.trim();
      const maxUnits = decimalToUnits(maxUsdc);
      const previous = transact(orders => existing(orders, requestId, request, maxUnits));
      if (previous) return previous;
      const supported = [...new Set(catalog.map(item => item.service))];
      const matches = supported.filter(service => services[service].test(request));
      const service = planner ? await planner({ request, services: supported }) : matches.length === 1 ? matches[0] : null;
      if (!supported.includes(service)) fail('unknown_service', 'Select a single supported service: ' + supported.join(', '), 422);
      return transact((orders, time) => {
        const replay = existing(orders, requestId, request, maxUnits);
        if (replay) return replay;
        const quotes = catalog.filter(item => item.service === service).sort((a, b) =>
          BigInt(a.amountUnits) === BigInt(b.amountUnits) ? a.sku.localeCompare(b.sku) : BigInt(a.amountUnits) < BigInt(b.amountUnits) ? -1 : 1);
        const winner = quotes[0], id = randomUUID();
        const order = {
          id, requestId, request, service, planner: planner ? 'model' : 'local rules', quotes,
          ...winner, maxUnits, createdAt: iso(time), expiresAt: iso(time + policy.quoteTtlMs),
          mode, settlementKey: 'purchase-' + id, events: []
        };
        order.approvalHash = sha256([id, mode, winner.sku, winner.merchant, winner.recipient, winner.amountUnits, order.expiresAt, maxUnits, policy]);
        const reason = rejection(order, orders, time);
        if (reason) { order.rejectionReason = reason; note(order, 'rejected', time, reason); }
        else if (BigInt(order.amountUnits) > BigInt(policy.autoApproveUnits)) note(order, 'approval_required', time, 'Human approval required for this amount');
        else note(order, 'ready', time, 'Within autonomous purchase limit');
        orders.push(order);
        return order;
      });
    },
    async decide(id, decision) {
      if (!['approve', 'deny'].includes(decision)) fail('invalid_decision', 'Choose approve or deny');
      return transact((orders, time) => {
        const order = getOrder(orders, id);
        if (order.decision === decision) return order;
        if (order.state !== 'approval_required') fail('invalid_state', 'Order is ' + order.state, 409);
        order.decision = decision;
        note(order, decision === 'approve' ? 'ready' : 'denied', time, decision === 'approve' ? 'Human approved the locked invoice' : 'Human denied the purchase');
        return order;
      });
    },
    async reserveSettlement(id, intent = {}) {
      return transact((orders, time) => {
        const order = getOrder(orders, id);
        if (['settled', 'settling'].includes(order.state)) return { order, acquired: false };
        if (order.state !== 'ready') fail('invalid_state', 'Order is ' + order.state, 409);
        const reason = rejection(order, orders, time);
        if (reason) {
          order.rejectionReason = reason;
          note(order, 'rejected', time, reason);
          return { order, acquired: false };
        }
        if (BigInt(order.amountUnits) > BigInt(policy.autoApproveUnits) && order.decision !== 'approve') {
          note(order, 'approval_required', time, 'Updated policy requires human approval');
          return { order, acquired: false };
        }
        if (intent.approvalHash && intent.approvalHash !== order.approvalHash) fail('intent_mismatch', 'Approval digest differs from the invoice', 409);
        order.settlementIntent = { ...intent, approvalHash: order.approvalHash, invoiceId: id };
        note(order, 'settling', time, 'Reserved for settlement');
        return { order, acquired: true };
      });
    },
    async finishSettlement(id, receipt) {
      return transact((orders, time) => {
        const order = getOrder(orders, id);
        if (!['settling','settled'].includes(order.state)) fail('invalid_state', 'Order is ' + order.state, 409);
        if (receipt?.mode !== mode) fail('receipt_mismatch', 'Receipt mode differs from order', 409);
        if (mode === 'demo') {
          if (receipt.simulated !== true || receipt.transactionId || receipt.explorerUrl) fail('receipt_mismatch', 'Demo requires a labeled simulation', 409);
        } else if (receipt.verified !== true || !receipt.transactionId || receipt.recipient !== order.recipient ||
          receipt.amountUnits !== order.amountUnits || receipt.tokenId !== '0.0.429274' ||
          (order.settlementIntent.transactionId ? order.settlementIntent.transactionId !== receipt.transactionId : order.approvalHash !== receipt.approvalHash) ||
          orders.some(other => other.id !== id && other.receipt?.transactionId === receipt.transactionId)) {
          fail('receipt_mismatch', 'Testnet receipt does not match the locked invoice', 409);
        }
        if (order.state === 'settled') {
          if (order.receipt.transactionId !== receipt.transactionId) fail('receipt_conflict', 'Order already settled by another transaction', 409);
          if (mode === 'hedera-testnet' && order.receipt.auditStatus === 'pending' &&
              ['confirmed', 'failed'].includes(receipt.auditStatus) && receipt.audit?.status === receipt.auditStatus) {
            order.receipt.auditStatus = receipt.auditStatus;
            order.receipt.audit = structuredClone(receipt.audit);
            note(order, 'settled', time, 'Hedera audit message ' + receipt.auditStatus);
          }
          return order;
        }
        order.receipt = structuredClone(receipt);
        order.settledAt = iso(time);
        note(order, 'settled', time, mode === 'demo' ? 'Simulated settlement' : 'Verified Hedera testnet settlement');
        return order;
      });
    },
    async releaseFailedSettlement(id, proof) {
      return transact((orders, time) => {
        const order = getOrder(orders, id);
        if (mode !== 'hedera-testnet' || order.state !== 'settling' || proof?.finalFailure !== true || !proof.transactionId ||
            (order.settlementIntent.transactionId ? proof.transactionId !== order.settlementIntent.transactionId : proof.approvalHash !== order.approvalHash)) {
          fail('unverified_failure', 'Confirmed terminal outcome for this transaction is required', 409);
        }
        order.failure = { transactionId: proof.transactionId };
        note(order, 'failed', time, 'Hedera confirmed terminal failure');
        return order;
      });
    }
  };
}
