import { BASE_UNISWAP, prepareUniswapSwap, quoteUniswap } from './uniswap.mjs';

const TX_HASH = /^0x[0-9a-f]{64}$/i;
const USDC_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const addressWord = (address) => address.toLowerCase().slice(2).padStart(64, '0');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const request = (provider, method, params = []) => provider.request({ method, params });

async function verifyBase(provider) {
  if (BigInt(await request(provider, 'eth_chainId')) !== 8453n) throw new Error('Select Base mainnet or its local fork');
}

/**
 * Call once in a user confirmation handler with a quote from quoteUniswap.
 * reserveIntent must durably claim this invoice and save the unsigned plan before wallet submission.
 * An existing claim must reject, including when an earlier attempt returned no hash.
 */
export async function executeApprovedSwap({ provider, quote, expectedAccount, confirmed, reserveIntent }) {
  if (confirmed !== true || typeof reserveIntent !== 'function') throw new Error('Explicit confirmation and an intent journal are required');
  await verifyBase(provider);
  const accounts = await request(provider, 'eth_accounts');
  if (!same(accounts[0], expectedAccount)) throw new Error('Selected wallet differs from the approved account');
  const tx = prepareUniswapSwap({ quote, recipient: expectedAccount });
  const cap = BigInt(quote.maxInputWei);
  async function wethRead(data) {
    const result = await request(provider, 'eth_call', [{ to: BASE_UNISWAP.tokenIn, data }, 'latest']);
    if (typeof result !== 'string' || !/^0x[0-9a-f]{64}$/i.test(result)) throw new Error('Invalid WETH contract response');
    return BigInt(result);
  }
  const owner = addressWord(expectedAccount);
  const [balance, allowance] = await Promise.all([
    wethRead('0x70a08231' + owner),
    wethRead('0xdd62ed3e' + owner + addressWord(tx.to)),
  ]);
  if (balance < cap) throw new Error('Insufficient WETH balance for the approved cap');
  if (allowance < cap) throw new Error('Router WETH allowance is below the approved cap');

  const draft = Object.freeze({
    status: 'unresolved', chainId: tx.chainId, account: expectedAccount,
    data: tx.data, amountOutUnits: quote.amountOutUnits, maxInputWei: quote.maxInputWei,
  });
  await reserveIntent(draft);
  // Recheck the deadline after local persistence. A signing delay is also bounded by router calldata.
  prepareUniswapSwap({ quote, recipient: expectedAccount });
  const walletTx = { from: expectedAccount, to: tx.to, data: tx.data, value: tx.value, chainId: '0x2105' };
  try {
    const hash = await request(provider, 'eth_sendTransaction', [walletTx]);
    if (typeof hash !== 'string' || !TX_HASH.test(hash)) return draft;
    return { ...draft, status: 'submitted', transactionHash: hash };
  } catch (error) {
    if (error.code === 4001) return { ...draft, status: 'declined' };
    // The wallet or RPC may have broadcast before disconnecting. The caller must reconcile this intent.
    return draft;
  }
}

/** Read the wallet submission from Base and verify the actual router call and native USDC transfer. */
export async function reconcileSwap({ provider, submission, transactionHash = submission.transactionHash }) {
  await verifyBase(provider);
  if (!transactionHash) return { ...submission, status: submission.status === 'declined' ? 'declined' : 'unresolved' };
  if (!TX_HASH.test(transactionHash)) throw new Error('Invalid transaction hash');
  const pending = { ...submission, transactionHash, status: 'submitted' };
  const receipt = await request(provider, 'eth_getTransactionReceipt', [transactionHash]);
  if (!receipt) return pending;

  const tx = await request(provider, 'eth_getTransactionByHash', [transactionHash]);
  if (!tx || !same(receipt.transactionHash, transactionHash) || !same(tx.hash, transactionHash)
      || !same(receipt.blockHash, tx.blockHash) || !same(receipt.to, BASE_UNISWAP.router)
      || !same(tx.to, BASE_UNISWAP.router) || !same(tx.from, submission.account)
      || !same(receipt.from, submission.account) || !same(tx.input, submission.data) || BigInt(tx.value) !== 0n) {
    throw new Error('Transaction identity does not match the approved swap');
  }
  const included = { ...pending, blockNumber: receipt.blockNumber, blockHash: receipt.blockHash };
  if (receipt.status === '0x0') return { ...included, status: 'reverted' };
  if (receipt.status !== '0x1') throw new Error('Unrecognized transaction status');
  const transfer = receipt.logs.find((log) =>
    !log.removed && same(log.address, BASE_UNISWAP.tokenOut) && log.topics.length === 3
    && same(log.topics[0], USDC_TRANSFER) && /^0x0{24}[0-9a-f]{40}$/i.test(log.topics[1])
    && BigInt(log.topics[1]) !== 0n && same(log.topics[2], '0x' + addressWord(submission.account))
    && /^0x[0-9a-f]{64}$/i.test(log.data) && BigInt(log.data) === BigInt(submission.amountOutUnits));
  if (!transfer) throw new Error('Exact Base USDC delivery is missing from the confirmed receipt');
  return { ...included, status: 'confirmed', usdcTransferLogIndex: transfer.logIndex };
}

async function localCli(args) {
  const { readFile, writeFile, open } = await import('node:fs/promises');
  const [action, journal, amountOrHash, cap] = args;
  if (!journal || !['submit', 'check'].includes(action) || (action === 'submit' && !cap)) {
    throw new Error('Usage: node src/swap-wallet.mjs submit JOURNAL USDC_UNITS MAX_WETH_WEI | check JOURNAL [WALLET_HASH]');
  }
  const rpcUrl = 'http://127.0.0.1:8545';
  let id = 0;
  const provider = {
    async request({ method, params }) {
      const res = await fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('Local Anvil HTTP ' + res.status);
      const msg = await res.json();
      if (msg.error) throw Object.assign(new Error(msg.error.message), { code: msg.error.code });
      return msg.result;
    },
  };
  const version = await request(provider, 'web3_clientVersion');
  if (!/anvil/i.test(version)) throw new Error('The CLI only accepts Anvil on loopback');
  await verifyBase(provider);
  if (action === 'check') {
    const submission = JSON.parse(await readFile(journal, 'utf8'));
    let outcome = {};
    try { outcome = JSON.parse(await readFile(journal + '.outcome.json', 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const result = await reconcileSwap({ provider, submission: { ...submission, ...outcome },
      transactionHash: amountOrHash || outcome.transactionHash });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const quote = await quoteUniswap({ rpcUrl, amountOutUnits: amountOrHash, maxInputWei: cap });
  const [expectedAccount] = await request(provider, 'eth_accounts');
  // Exclusive creation makes two submit attempts against the same journal mutually exclusive.
  const result = await executeApprovedSwap({ provider, quote, expectedAccount, confirmed: true,
    async reserveIntent(draft) {
      const file = await open(journal, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(draft)); await file.sync(); } finally { await file.close(); }
    } });
  // Keep the approved draft available if persistence after broadcast fails.
  const outcome = JSON.stringify({ status: result.status, transactionHash: result.transactionHash });
  await writeFile(journal + '.outcome.json', outcome, { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify(result, null, 2));
}

if (typeof process !== 'undefined' && process.argv?.[1]) {
  const { pathToFileURL } = await import('node:url');
  if (pathToFileURL(process.argv[1]).href === import.meta.url) {
    localCli(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
  }
}
