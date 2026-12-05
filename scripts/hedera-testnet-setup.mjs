// Prepare a Hedera testnet operator for the purchase desk (in-event helper, December 5, 2026).
// Run: node --env-file=.env scripts/hedera-testnet-setup.mjs
// Needs HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY in .env (from portal.hedera.com, testnet).
// It associates the operator with Circle's testnet USDC, creates the HCS audit topic and a merchant
// account when they are missing, generates the agent and operator desk tokens, and appends only the
// missing values to .env. It prints public IDs, balances and links, never a key or token.
import {readFileSync, appendFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';

const USDC = '0.0.429274';
const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';
const ENV_FILE = process.env.RAIL_ENV_FILE || '.env';
const idPattern = /^0\.0\.[1-9]\d*$/;
const hashscan = (kind, id) => `https://hashscan.io/testnet/${kind}/${id}`;
const out = {network: 'hedera-testnet', created: [], next: []};

async function mirror(path) {
  const res = await fetch(MIRROR + path, {signal: AbortSignal.timeout(10000)});
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Mirror Node HTTP ' + res.status);
  return res.json();
}
async function usdcBalance(account) {
  const body = await mirror(`/accounts/${account}/tokens?token.id=${USDC}`);
  const row = body?.tokens?.find(t => t.token_id === USDC);
  return row ? {associated: true, units: String(row.balance)} : {associated: false, units: '0'};
}
const usdc = units => (Number(units) / 1e6).toString();
function remember(name, value) {
  appendFileSync(ENV_FILE, `\n${name}=${value}`);
  process.env[name] = value;
}

const payer = process.env.HEDERA_OPERATOR_ID;
const rawKey = process.env.HEDERA_OPERATOR_KEY;
if (!idPattern.test(payer ?? '') || !rawKey) {
  console.log(JSON.stringify({missing: ['HEDERA_OPERATOR_ID', 'HEDERA_OPERATOR_KEY'].filter(n => !process.env[n]),
    hint: 'Create a testnet account at https://portal.hedera.com and put its account ID and DER-encoded private key in .env.'}, null, 2));
  process.exit(1);
}
const sdk = await import('@hashgraph/sdk');
let key;
try {
  key = rawKey.startsWith('ecdsa:') ? sdk.PrivateKey.fromStringECDSA(rawKey.slice(6))
    : rawKey.startsWith('ed25519:') ? sdk.PrivateKey.fromStringED25519(rawKey.slice(8)) : sdk.PrivateKey.fromStringDer(rawKey);
} catch {
  console.log(JSON.stringify({error: 'HEDERA_OPERATOR_KEY could not be read. Paste the DER-encoded private key from the portal.'}));
  process.exit(1);
}
const account = await mirror(`/accounts/${payer}`);
if (!account) {
  console.log(JSON.stringify({error: `Testnet account ${payer} was not found on the Mirror Node.`}));
  process.exit(1);
}
if (['ECDSA_SECP256K1', 'ED25519'].includes(account.key?._type) && account.key.key.toLowerCase() !== key.publicKey.toStringRaw().toLowerCase()) {
  console.log(JSON.stringify({error: `HEDERA_OPERATOR_KEY does not match the key of ${payer}.`}));
  process.exit(1);
}
const client = sdk.Client.forTestnet().setOperator(sdk.AccountId.fromString(payer), key);
try {
  out.operator = {account: payer, hbar: Number(account.balance.balance) / 1e8, url: hashscan('account', payer)};

  let held = await usdcBalance(payer);
  if (!held.associated) {
    const tx = await new sdk.TokenAssociateTransaction().setAccountId(sdk.AccountId.fromString(payer)).setTokenIds([sdk.TokenId.fromString(USDC)]).execute(client);
    await tx.getReceipt(client);
    out.created.push({what: 'operator USDC association', transaction: tx.transactionId.toString()});
    held = {associated: true, units: '0'};
  }
  out.operator.usdc = usdc(held.units);

  if (!idPattern.test(process.env.HEDERA_TOPIC_ID ?? '')) {
    const tx = await new sdk.TopicCreateTransaction().setSubmitKey(key.publicKey)
      .setTopicMemo('DalloPay Agentic Markets settlement audit').execute(client);
    const topic = (await tx.getReceipt(client)).topicId.toString();
    remember('HEDERA_TOPIC_ID', topic);
    out.created.push({what: 'HCS audit topic', id: topic, url: hashscan('topic', topic)});
  }
  out.topic = {id: process.env.HEDERA_TOPIC_ID, url: hashscan('topic', process.env.HEDERA_TOPIC_ID)};

  if (!idPattern.test(process.env.HEDERA_RECIPIENT_ID ?? '')) {
    const merchantKey = sdk.PrivateKey.generateECDSA();
    const tx = await new sdk.AccountCreateTransaction().setKeyWithoutAlias(merchantKey.publicKey)
      .setInitialBalance(new sdk.Hbar(1)).setMaxAutomaticTokenAssociations(5)
      .setAccountMemo('DalloPay demo merchant (testnet)').execute(client);
    const merchant = (await tx.getReceipt(client)).accountId.toString();
    remember('HEDERA_RECIPIENT_KEY', merchantKey.toStringDer());
    remember('HEDERA_RECIPIENT_ID', merchant);
    out.created.push({what: 'demo merchant account', id: merchant, url: hashscan('account', merchant)});
  }
  const merchant = process.env.HEDERA_RECIPIENT_ID;
  if (merchant === payer) throw new Error('HEDERA_RECIPIENT_ID must differ from the operator.');
  out.merchant = {account: merchant, url: hashscan('account', merchant)};

  for (const name of ['RAIL_AGENT_TOKEN', 'OPERATOR_TOKEN']) {
    if ((process.env[name] ?? '').length < 24) { remember(name, randomBytes(24).toString('hex')); out.created.push({what: name + ' (written to .env)'}); }
  }
  if (!process.env.RAIL_MODE) { remember('RAIL_MODE', 'hedera-testnet'); out.created.push({what: 'RAIL_MODE=hedera-testnet'}); }

  if (Number(held.units) < 3000000) out.next.push(`Request test USDC for ${payer} at https://faucet.circle.com (network: Hedera Testnet). The podcast purchase needs 3 USDC.`);
  if (out.operator.hbar < 5) out.next.push('Operator test HBAR is low. Refill it in the Hedera portal.');
  if (!out.next.length) out.next.push('Ready: start the desk with "npm run start:testnet".');
  console.log(JSON.stringify(out, null, 2));
} catch (error) {
  console.log(JSON.stringify({...out, error: String(error?.message ?? error).slice(0, 200)}, null, 2));
  process.exitCode = 1;
} finally {
  client.close();
}
