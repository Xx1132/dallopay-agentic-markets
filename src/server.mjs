import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomBytes, createHash, timingSafeEqual} from 'node:crypto';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createMarket, createModelPlanner} from './market.mjs';
import {createSettlementWorkflow, formatOrder, httpError} from './workflow.mjs';
import {quoteUniswap, prepareUniswapSwap} from './uniswap.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const assets = new Map([['/', ['index.html','text/html; charset=utf-8']],
  ['/index.html',['index.html','text/html; charset=utf-8']],
  ['/app.js',['app.js','text/javascript; charset=utf-8']], ['/style.css',['style.css','text/css; charset=utf-8']]]);
const presets = [
  ['transcription','Transcription','Transcribe a podcast'],
  ['translation','Translation','Translate a document'],
  ['render','Film render','Render a film'],
  ['preview','Preview','Generate a preview']
].map(([id,name,example])=>({id,name,example}));

function send(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'});
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw httpError(415, 'Use application/json for this request.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw httpError(413, 'Request body exceeds 8 KB.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw httpError(400, 'Expected a JSON object.'); }
}

function authorized(input, token) {
  const digest = v => createHash('sha256').update(v).digest();
  return typeof input === 'string' && timingSafeEqual(digest(input),digest(token));
}

function budgetInUsdc(units) {
  if (typeof units !== 'string' || !/^[1-9][0-9]{0,14}$/.test(units)) {
    throw httpError(400, 'maxAmountUnits must be a positive integer string in micro-USDC.');
  }
  return (units.padStart(7,'0').slice(0,-6) + '.' + units.padStart(7,'0').slice(-6));
}

export function createApp({env = process.env, dataDir = env.RAIL_DATA_DIR || resolve('data'),
  market: injectedMarket, quote = quoteUniswap, prepare = prepareUniswapSwap, hedera: injectedHedera} = {}) {
  const mode = env.RAIL_MODE || 'demo';
  if (!['demo','hedera-testnet'].includes(mode)) throw new Error('RAIL_MODE must be demo or hedera-testnet.');
  if (mode === 'hedera-testnet') {
    for (const name of ['OPERATOR_TOKEN','RAIL_AGENT_TOKEN','HEDERA_OPERATOR_ID','HEDERA_OPERATOR_KEY','HEDERA_TOPIC_ID','HEDERA_RECIPIENT_ID']) {
      if (!env[name]) throw new Error(name + ' is required in hedera-testnet mode.');
    }
    if (Math.min(env.OPERATOR_TOKEN.length,env.RAIL_AGENT_TOKEN.length) < 24 || env.OPERATOR_TOKEN === env.RAIL_AGENT_TOKEN) {
      throw new Error('Use distinct operator and agent credentials of at least 24 characters each.');
    }
    if (!/^0\.0\.[1-9]\d*$/.test(env.HEDERA_RECIPIENT_ID)) throw new Error('Set an explicit numeric Hedera merchant account ID.');
    if (env.HEDERA_RECIPIENT_ID === env.HEDERA_OPERATOR_ID) throw new Error('The demo merchant account must differ from the payer.');
  }
  const operatorToken = env.OPERATOR_TOKEN || randomBytes(24).toString('hex');
  const publicOrigin = env.RAIL_PUBLIC_ORIGIN ? new URL(env.RAIL_PUBLIC_ORIGIN).origin : null;
  const baseLimit = env.UNISWAP_MAX_INPUT_WEI || '50000000000000000';
  if (!/^[1-9]\d*$/.test(baseLimit)) throw new Error('UNISWAP_MAX_INPUT_WEI must be a positive integer.');
  const planner = env.RAIL_MODEL ? createModelPlanner({model:env.RAIL_MODEL,apiKey:env.RAIL_MODEL_API_KEY,
    url:env.RAIL_MODEL_URL}) : undefined;
  const market = injectedMarket ?? createMarket({ledgerPath:join(dataDir,mode,'market.json'), mode,planner,
    ...(mode === 'hedera-testnet' ? {recipient:env.HEDERA_RECIPIENT_ID} : {})});
  let hederaPromise;
  function getHedera() {
    if (injectedHedera) return injectedHedera;
    if (!hederaPromise) {
      hederaPromise = import('./hedera.mjs').then(({createHederaTestnet}) => createHederaTestnet({
        payer:env.HEDERA_OPERATOR_ID, privateKey:env.HEDERA_OPERATOR_KEY, topicId:env.HEDERA_TOPIC_ID,
        journalDir:join(dataDir,mode,'transactions')
      })).catch(error => { hederaPromise = undefined; throw error; });
    }
    return hederaPromise;
  }
  const settle = createSettlementWorkflow(market,mode,getHedera);
  async function fundingRoute(order) {
    if (!['ready','approval_required'].includes(order.state)) throw httpError(409,'A current payable quote is required.');
    try {
      const result = await quote({amountOutUnits:order.amountUnits,maxInputWei:baseLimit,rpcUrl:env.BASE_RPC_URL});
      const swap = env.BASE_RECIPIENT && order.state === 'ready' ? prepare({quote:result,recipient:env.BASE_RECIPIENT}) : undefined;
      return {quote:result,swap,execution:'unsigned',settlementFunding:'separate-hedera-treasury'};
    } catch (error) {
      throw httpError(502,'Uniswap quote unavailable: ' + String(error.message).replace(/https?:\/\/[^\s]+/gi,'[RPC]').slice(0,240));
    }
  }
  async function execute(order, funding) {
    const route = order.state === 'ready' && funding === 'uniswap-quote' ? await fundingRoute(order) : undefined;
    const result = await settle(order.id,route?.quote);
    return {...result,order:formatOrder(result.order),...(route ? {funding:route} : {})};
  }
  async function handler(req,res) {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const host = req.headers.host || '';
    const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
    if (!local && (!publicOrigin || new URL(publicOrigin).host !== host)) throw httpError(403,'Unrecognized server host.');
    const uri = new URL(req.url, 'http://localhost');
    const path = uri.pathname;
    if (req.method === 'GET' && assets.has(path)) {
      const [file,type] = assets.get(path);
      const bytes = await readFile(join(publicDir,file));
      res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache'}); res.end(bytes); return;
    }
    if (req.method === 'GET' && path === '/api/config') {
      const snap = await market.snapshot();
      const policy = {...snap.policy, perOrderLimitUnits:snap.policy.perOrderUnits, dailyLimitUnits:snap.policy.dailyUnits};
      return send(res,200,{mode,planner:planner ? 'model' : 'local rules',approvalTokenRequired:true,policy,services:presets,spentUnits:snap.spentUnits,
        reservedUnits:snap.reservedUnits,maxInputWei:baseLimit,
        ...(mode === 'demo' && !env.OPERATOR_TOKEN ? {demoOperatorToken:operatorToken} : {})});
    }
    if (req.method === 'GET' && path === '/api/orders') {
      const snapshot = await market.snapshot();
      return send(res,200,{orders:snapshot.orders.map(formatOrder)});
    }
    const route = path.match(/^\/api\/orders\/([\w-]+)(?:\/(approve|reject|settle))?$/);
    if (route && !route[2] && req.method === 'GET') return send(res,200,{order:formatOrder(await market.get(route[1]))});
    if (req.method !== 'POST') throw httpError(404,'Route not found.');
    const origin = req.headers.origin;
    if (origin && origin !== publicOrigin && !(local && origin === 'http://' + host)) throw httpError(403,'Cross-origin actions are disabled.');
    const data = await readJson(req);
    const runAgent = path === '/api/agent/run';
    if (data.funding != null && data.funding !== 'uniswap-quote') throw httpError(400,'Unsupported funding option.');
    if (mode === 'hedera-testnet' && (runAgent || path === '/api/orders' || route?.[2] === 'settle') &&
        !authorized(req.headers['x-agent-token'],env.RAIL_AGENT_TOKEN)) {
      throw httpError(403,'A testnet agent credential is required to execute or reconcile an order.');
    }
    if (path === '/api/orders' || runAgent) {
      if (typeof data.goal !== 'string' || !data.goal.trim() || data.goal.length > 500 ||
          typeof data.requestId !== 'string' || !/^[\w.-]{1,100}$/.test(data.requestId)) {
        throw httpError(400,'Supply a purchase goal and a stable requestId.');
      }
      const maxUsdc = data.maxAmountUnits == null ? undefined : budgetInUsdc(data.maxAmountUnits);
      const order = await market.plan({request:data.goal,requestId:data.requestId,maxUsdc});
      if (runAgent && ['ready','settling','settled'].includes(order.state)) {
        return send(res,200,await execute(order,data.funding));
      }
      return send(res,200,{order:formatOrder(order)});
    }
    if (route?.[2] === 'approve' || route?.[2] === 'reject') {
      if (!authorized(req.headers['x-operator-token'],operatorToken)) throw httpError(403,'An operator credential is required.');
      const order = await market.decide(route[1],route[2] === 'approve' ? 'approve' : 'deny');
      return send(res,200,{order:formatOrder(order)});
    }
    if (route?.[2] === 'settle') {
      return send(res,200,await execute(await market.get(route[1]),data.funding));
    }
    if (path === '/api/uniswap/quote') {
      if (typeof data.orderId !== 'string') throw httpError(400,'Select an order for this quote.');
      return send(res,200,await fundingRoute(await market.get(data.orderId)));
    }
    throw httpError(404,'Route not found.');
  }
  const server = createServer((req,res) => {
    handler(req,res).catch(err => {
      if (res.headersSent || res.destroyed) return;
      const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
      send(res,status,{error:status === 500 ? 'The rail could not complete this operation. Check configuration or retry the same order.' : err.message,
        ...(err.code && status < 500 ? {code:err.code} : {})});
    });
  });
  server.on('close',() => { if (hederaPromise) hederaPromise.then(h => h.close()).catch(()=>{}); });
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT || 3000);
  const server = createApp();
  server.listen(port,'127.0.0.1',()=>console.log('DalloPay Agentic Markets Rail at http://127.0.0.1:' + port));
}
