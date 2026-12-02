import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.mjs';

async function start(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dallo-http-'));
  const server = createApp({env:{},dataDir,...options});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir,{recursive:true,force:true});
  });
  async function request(path, body, extra = {}) {
    const res = await fetch(origin + path,body === undefined ? {} : {
      method:'POST',headers:{'content-type':'application/json',...extra},body:JSON.stringify(body)
    });
    return {status:res.status,body:await res.json()};
  }
  return {request,origin};
}

test('autonomous purchase replays one receipt and refuses hard spending limits',async t => {
  const {request,origin} = await start(t);
  const page = await fetch(origin + '/');
  assert.equal(page.status,200);
  assert.match(await page.text(),/DalloPay/i);
  const req = {goal:'Transcribe a podcast',requestId:'purchase-one'};
  const results = await Promise.all(Array.from({length:3},() => request('/api/agent/run',req)));
  for (const result of results) {
    assert.equal(result.status,200);
    const o = result.body.order;
    assert.equal(o.status,'settled');
    assert.equal(o.amountUnits,'3000000');
    assert.ok(o.quotes.length >= 2);
    assert.equal(o.receipt.verified,false);
    assert.equal(o.receipt.mode,'demo');
    assert.equal(o.receipt.txId,undefined);
    assert.equal(o.receipt.reference,results[0].body.order.receipt.reference);
  }
  assert.equal((await request('/api/config')).body.spentUnits,'3000000');
  const blocked = (await request('/api/agent/run',{goal:'Render a film',requestId:'purchase-two'})).body.order;
  assert.equal(blocked.status,'blocked');
  assert.equal((await request('/api/orders/' + blocked.id + '/settle',{})).status,409);
  const budget = (await request('/api/orders',{goal:req.goal,requestId:'flat-budget',maxAmountUnits:'2000000'})).body.order;
  assert.equal(budget.status,'blocked');
  assert.equal((await request('/api/orders',{...req,goal:'Generate a preview'})).status,409);
});

test('approval locks invoice terms and requires operator authorization',async t => {
  const {request} = await start(t,{env:{OPERATOR_TOKEN:'operator-only'}});
  const cfg = await request('/api/config');
  assert.equal(cfg.body.demoOperatorToken,undefined);
  const locked = (await request('/api/agent/run',{goal:'Translate a document',requestId:'translate'})).body.order;
  assert.equal(locked.status,'awaiting_approval');
  assert.equal(locked.amountUnits,'12000000');
  const base = '/api/orders/' + locked.id;
  assert.equal((await request(base + '/settle',{})).status,409);
  assert.equal((await request(base + '/approve',{})).status,403);
  assert.equal((await request(base + '/approve',{}, {'x-operator-token':'operator-only',origin:'https://untrusted.invalid'})).status,403);
  const approved = await request(base + '/approve',{amountUnits:'5',recipient:'fake'}, {'x-operator-token':'operator-only'});
  assert.equal(approved.body.order.status,'approved');
  assert.equal(approved.body.order.amountUnits,locked.amountUnits);
  assert.equal(approved.body.order.recipient,locked.recipient);
  assert.equal((await request(base + '/settle',{})).body.order.status,'settled');
});

test('Uniswap API ties an unsigned transaction to a stored, approved purchase',async t => {
  const calls = [];
  const fakeQuote = async p => {
    calls.push(p);
    return {mode:'live',chainId:8453,amountOutUnits:p.amountOutUnits,maxInputWei:p.maxInputWei};
  };
  const {request} = await start(t,{env:{BASE_RECIPIENT:'configured-recipient'},quote:fakeQuote,
    prepare:({recipient})=>({to:'mock-router',recipient})});
  const order = (await request('/api/orders',{goal:'Generate a preview',requestId:'quote-test'})).body.order;
  const res = await request('/api/uniswap/quote',{orderId:order.id,amountOutUnits:'1',maxInputWei:'1',recipient:'client-supplied'});
  assert.equal(res.status,200);
  assert.equal(res.body.quote.amountOutUnits,'1000000');
  assert.equal(calls[0].maxInputWei,'50000000000000000');
  assert.equal(res.body.swap.recipient,'configured-recipient');
  assert.equal(res.body.settlementFunding,'separate-hedera-treasury');
  const review = (await request('/api/orders',{goal:'Translate a document',requestId:'unapproved-quote'})).body.order;
  assert.equal((await request('/api/uniswap/quote',{orderId:review.id})).body.swap,undefined);
});

test('testnet authorization, uncertain-payment retry, pending audit and final evidence',async t => {
  const calls = [];
  const agentToken = 'agent-token-is-separate-and-long';
  const liveEnv = {
    RAIL_MODE:'hedera-testnet',OPERATOR_TOKEN:'review-secret-with-enough-entropy',RAIL_AGENT_TOKEN:agentToken,
    HEDERA_OPERATOR_KEY:'unused-mock-key',HEDERA_OPERATOR_ID:'0.0.101',HEDERA_RECIPIENT_ID:'0.0.202',HEDERA_TOPIC_ID:'0.0.303'
  };
  const hedera = { async settle(intent) {
    calls.push(intent);
    if (calls.length === 1) return {status:'pending',transactionId:'0.0.101@123.456'};
    const auditStatus = calls.length === 2 ? 'pending':'confirmed';
    return {status:'confirmed',transactionId:'0.0.101@123.456',auditStatus,audit:{status:auditStatus}};
  }};
  const {request} = await start(t,{env:liveEnv,hedera});
  const req = {goal:'Transcribe a podcast',requestId:'retry'};
  assert.equal((await request('/api/agent/run',req)).status,403);
  assert.equal((await request('/api/orders',req)).status,403);
  const order = (await request('/api/orders',req,{'x-agent-token':agentToken})).body.order;
  const base = '/api/orders/' + order.id + '/settle';
  assert.equal((await request(base,{}, {'x-agent-token':liveEnv.OPERATOR_TOKEN})).status,403);
  const headers = {'x-agent-token':agentToken};
  assert.equal((await request(base,{},headers)).body.order.status,'settling');
  assert.equal((await request(base,{},headers)).body.order.receipt.auditStatus,'pending');
  assert.equal((await request(base,{},headers)).body.order.receipt.auditStatus,'confirmed');
  assert.equal((await request(base,{},headers)).body.order.status,'settled');
  assert.equal(calls.length,3);
  assert.deepEqual(calls[0],calls[2]);
  assert.equal(calls[2].recipient,'0.0.202');
  assert.equal(calls[2].amountMicro,'3000000');
  assert.equal((await request('/api/config')).body.spentUnits,'3000000');
});


test('agent optionally obtains an exact-output quote before settlement and stops on quote failure', async t => {
  let reachable = false;
  const {request} = await start(t,{quote:async params => {
    if (!reachable) throw new Error('RPC offline');
    return {chainId:8453,blockNumber:'0xabc',fee:500,amountInWei:'100000',amountOutUnits:params.amountOutUnits,maxInputWei:'101000'};
  }});
  const input = {goal:'Generate a preview',requestId:'gated-run',funding:'uniswap-quote'};
  assert.equal((await request('/api/agent/run',input)).status,502);
  const orders = (await request('/api/orders')).body.orders;
  assert.equal(orders[0].status,'approved');
  assert.equal((await request('/api/config')).body.spentUnits,'0');
  reachable = true;
  const succeeded = (await request('/api/agent/run',input)).body;
  assert.equal(succeeded.order.status,'settled');
  assert.equal(succeeded.order.settlementIntent.uniswapQuote.blockNumber,'0xabc');
  assert.equal(succeeded.funding.settlementFunding,'separate-hedera-treasury');
  assert.equal(succeeded.funding.quote.amountOutUnits,succeeded.order.amountUnits);
});
