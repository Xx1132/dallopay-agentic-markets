import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.mjs';
import {createDeskClient, createMcpServer, PROTOCOL_VERSIONS, TOOLS} from '../src/mcp.mjs';

const adapter = fileURLToPath(new URL('../src/mcp.mjs', import.meta.url));

async function startDesk(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dallo-mcp-'));
  const server = createApp({env: {}, dataDir, ...options});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await rm(dataDir, {recursive: true, force: true});
  });
  async function request(path, body, headers = {}) {
    const res = await fetch(origin + path, body === undefined ? {} : {
      method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)
    });
    return {status: res.status, body: await res.json()};
  }
  return {origin, request};
}

// A minimal MCP client over a real child process and the stdio transport.
function stdioClient(t, env) {
  const child = spawn(process.execPath, [adapter], {env: {...process.env, RAIL_AGENT_TOKEN: '', ...env}, stdio: ['pipe', 'pipe', 'pipe']});
  const waiting = new Map();
  const lines = [];
  let buffer = '', stderr = '', next = 1;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      lines.push(line);
      const message = JSON.parse(line);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => child.kill());
  function rpc(method, params) {
    const id = next++;
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, ...(params ? {params} : {})}) + '\n');
    return new Promise((done, fail) => {
      waiting.set(id, done);
      setTimeout(() => fail(new Error('No reply to ' + method + ': ' + stderr)), 15000).unref();
    });
  }
  return {
    rpc, lines, waiting,
    write: line => child.stdin.write(line + '\n'),
    call: async (name, args = {}) => (await rpc('tools/call', {name, arguments: args})).result
  };
}

test('an external agent drives the purchase desk over MCP stdio without approval authority', async t => {
  const desk = await startDesk(t);
  const operatorToken = (await desk.request('/api/config')).body.demoOperatorToken;
  assert.ok(operatorToken, 'the demo desk exposes its operator token to the local browser');
  const mcp = stdioClient(t, {RAIL_URL: desk.origin});

  const init = await mcp.rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}});
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, {tools: {listChanged: false}});
  assert.equal(init.result.serverInfo.name, 'dallopay-purchase-desk');
  mcp.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}));

  const {tools} = (await mcp.rpc('tools/list')).result;
  assert.deepEqual(tools.map(tool => tool.name),
    ['get_spending_policy', 'request_purchase', 'get_order', 'list_orders', 'quote_funding', 'settle_purchase']);
  assert.ok(tools.every(tool => tool.inputSchema.type === 'object' && tool.description));
  assert.ok(!tools.some(tool => /approv|deny|reject/i.test(tool.name)), 'no tool can approve a purchase');

  const policy = await mcp.call('get_spending_policy');
  assert.equal(policy.isError, undefined);
  assert.deepEqual(
    [policy.structuredContent.auto_approve_up_to_usdc, policy.structuredContent.per_purchase_limit_usdc,
      policy.structuredContent.daily_limit_usdc, policy.structuredContent.available_today_usdc],
    ['5', '25', '40', '40']);
  assert.deepEqual(JSON.parse(policy.content[0].text), policy.structuredContent);

  const podcast = await mcp.call('request_purchase', {goal: 'Transcribe a podcast', request_id: 'mcp-podcast'});
  const order = podcast.structuredContent;
  assert.equal(order.status, 'approved');
  assert.equal(order.vendor, 'Ink Studio');
  assert.equal(order.amount_usdc, '3');
  assert.deepEqual(order.quotes, [{vendor: 'Ink Studio', amount_usdc: '3'}, {vendor: 'Signal Works', amount_usdc: '4.5'}]);
  assert.equal(order.receipt, null, 'request_purchase never pays');
  assert.equal((await mcp.call('request_purchase', {goal: 'Transcribe a podcast', request_id: 'mcp-podcast'})).structuredContent.order_id, order.order_id);
  const conflict = await mcp.call('request_purchase', {goal: 'Generate a preview', request_id: 'mcp-podcast'});
  assert.equal(conflict.isError, true);
  assert.match(conflict.content[0].text, /HTTP 409/);

  const settled = (await mcp.call('settle_purchase', {order_id: order.order_id})).structuredContent;
  assert.equal(settled.status, 'settled');
  assert.equal(settled.receipt.simulated, true);
  assert.equal(settled.receipt.transaction_id, null);
  assert.match(settled.next_step, /No funds moved/);
  assert.equal((await mcp.call('settle_purchase', {order_id: order.order_id})).structuredContent.receipt.reference, settled.receipt.reference);

  const translation = (await mcp.call('request_purchase', {goal: 'Translate a document', request_id: 'mcp-translate', max_usdc: '20'})).structuredContent;
  assert.equal(translation.status, 'awaiting_approval');
  assert.equal(translation.amount_usdc, '12');
  assert.equal(translation.buyer_budget_usdc, '20');
  assert.match(translation.next_step, /cannot approve/);
  const early = await mcp.call('settle_purchase', {order_id: translation.order_id});
  assert.equal(early.isError, true);
  assert.match(early.content[0].text, /HTTP 409/);
  // Only the person at the desk, holding the operator credential, can approve.
  const approved = await desk.request('/api/orders/' + translation.order_id + '/approve', {}, {'x-operator-token': operatorToken});
  assert.equal(approved.body.order.status, 'approved');
  assert.equal((await mcp.call('get_order', {order_id: translation.order_id})).structuredContent.status, 'approved');
  assert.equal((await mcp.call('settle_purchase', {order_id: translation.order_id})).structuredContent.status, 'settled');

  const render = (await mcp.call('request_purchase', {goal: 'Render a film', request_id: 'mcp-render', max_usdc: '40'})).structuredContent;
  assert.equal(render.status, 'blocked');
  assert.match(render.reason, /Per-order/);
  assert.equal((await mcp.call('settle_purchase', {order_id: render.order_id})).isError, true);

  const recent = (await mcp.call('list_orders', {limit: 2})).structuredContent;
  assert.equal(recent.total, 3);
  assert.deepEqual(recent.orders.map(o => o.request_id), ['mcp-render', 'mcp-translate']);
  const after = (await mcp.call('get_spending_policy')).structuredContent;
  assert.equal(after.spent_today_usdc, '15');
  assert.equal(after.available_today_usdc, '25');
  // The desk ledger, not the adapter, holds the orders.
  assert.equal((await desk.request('/api/orders')).body.orders.length, 3);

  for (const [args, pattern] of [
    [{goal: 'Translate a document', request_id: 'bad-budget', max_usdc: '1.1234567'}, /six decimal places/],
    [{goal: 'Translate a document', request_id: 'zero-budget', max_usdc: '0'}, /greater than zero/],
    [{goal: 'Translate a document', request_id: 'has spaces'}, /request_id/],
    [{goal: 'Translate a document', request_id: 'extra', approve: true}, /Unsupported argument: approve/]
  ]) {
    const refused = await mcp.call('request_purchase', args);
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, pattern);
  }
  assert.equal((await desk.request('/api/orders')).body.orders.length, 3, 'invalid arguments never reach the desk');

  assert.equal((await mcp.rpc('tools/call', {name: 'approve_purchase', arguments: {}})).error.code, -32602);
  assert.equal((await mcp.rpc('resources/list')).error.code, -32601);
  assert.deepEqual((await mcp.rpc('ping')).result, {});
  mcp.write('this is not json');
  await new Promise(done => setTimeout(done, 200));
  assert.ok(mcp.lines.some(line => JSON.parse(line).error?.code === -32700));
  assert.ok(mcp.lines.every(line => !line.includes(operatorToken)), 'the operator token never reaches the agent');
});

test('testnet mode sends the agent credential and reconciles the same Hedera payment', async t => {
  const calls = [];
  const agentToken = 'agent-token-is-separate-and-long';
  const env = {
    RAIL_MODE: 'hedera-testnet', OPERATOR_TOKEN: 'review-secret-with-enough-entropy', RAIL_AGENT_TOKEN: agentToken,
    HEDERA_OPERATOR_KEY: 'unused-mock-key', HEDERA_OPERATOR_ID: '0.0.101', HEDERA_RECIPIENT_ID: '0.0.202', HEDERA_TOPIC_ID: '0.0.303'
  };
  const hedera = {async settle(intent) {
    calls.push(intent);
    if (calls.length === 1) return {status: 'pending', transactionId: '0.0.101@123.456', reason: 'awaiting-consensus-record'};
    return {status: 'confirmed', transactionId: '0.0.101@123.456', explorerUrl: 'https://hashscan.io/testnet/transaction/0.0.101-123-456',
      auditStatus: 'confirmed', audit: {status: 'confirmed', sequenceNumber: 7, mirrorUrl: 'https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.303/messages/7'}};
  }};
  const desk = await startDesk(t, {env, hedera});
  const anonymous = createMcpServer({desk: createDeskClient({baseUrl: desk.origin})});
  const denied = await anonymous({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'request_purchase', arguments: {goal: 'Transcribe a podcast', request_id: 'tn'}}});
  assert.equal(denied.result.isError, true);
  assert.match(denied.result.content[0].text, /HTTP 403/);

  const handle = createMcpServer({desk: createDeskClient({baseUrl: desk.origin, agentToken})});
  const call = async (name, args) => (await handle({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name, arguments: args}})).result.structuredContent;
  const order = await call('request_purchase', {goal: 'Transcribe a podcast', request_id: 'tn'});
  assert.equal(order.status, 'approved');
  assert.equal(order.recipient, '0.0.202');
  const first = await call('settle_purchase', {order_id: order.order_id});
  assert.equal(first.status, 'settling');
  assert.deepEqual(first.settlement, {status: 'pending', reason: 'awaiting-consensus-record'});
  assert.match(first.next_step, /never pays twice/);
  const final = await call('settle_purchase', {order_id: order.order_id});
  assert.equal(final.status, 'settled');
  assert.equal(final.receipt.transaction_id, '0.0.101@123.456');
  assert.equal(final.receipt.audit_status, 'confirmed');
  assert.equal(final.receipt.audit_sequence, 7);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1], 'the retry reconciles the same payment intent');
});

test('the adapter refuses plain-HTTP remote desks and negotiates a supported protocol version', async () => {
  assert.throws(() => createDeskClient({baseUrl: 'http://desk.example.com'}), /RAIL_URL/);
  assert.throws(() => createDeskClient({baseUrl: 'https://user:pass@desk.example.com'}), /RAIL_URL/);
  assert.equal(createDeskClient({baseUrl: 'https://desk.example.com/ignored/path'}).origin, 'https://desk.example.com');
  const handle = createMcpServer({desk: createDeskClient()});
  const future = await handle({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2099-01-01'}});
  assert.equal(future.result.protocolVersion, PROTOCOL_VERSIONS[0]);
  assert.equal(await handle({jsonrpc: '2.0', method: 'notifications/initialized'}), null);
  assert.equal((await handle([{jsonrpc: '2.0', id: 1, method: 'ping'}])).error.code, -32600);
  assert.equal(TOOLS.filter(tool => tool.annotations.readOnlyHint).length, 4);
});
