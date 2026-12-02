import {createHash} from 'node:crypto';

const STATUS = {
  ready: 'approved', approval_required: 'awaiting_approval', rejected: 'blocked',
  denied: 'rejected', expired: 'expired', settling: 'settling', settled: 'settled'
};

export function formatOrder(order) {
  const formatQuote = q => ({...q, vendor: q.merchant, name: q.service ?? q.sku});
  const quotes = (order.quotes ?? []).map(formatQuote);
  const selected = quotes.find(q => q.sku === order.sku && q.merchant === order.merchant)
    ?? (order.sku ? formatQuote(order) : null);
  return {
    ...order, goal: order.request, status: STATUS[order.state] ?? order.state, selected, quotes,
    reason: order.rejectionReason ?? order.reason ?? null
  };
}

export function httpError(status, message) {
  return Object.assign(new Error(message), {status});
}

/** One process owns a market ledger. Adapter journaling preserves the network ID across restarts. */
export function createSettlementWorkflow(market, mode, getHedera) {
  const inFlight = new Map();
  async function advance(id, fundingQuote) {
    const before = await market.get(id);
    if (before.state === 'settled' && (mode === 'demo' || before.receipt.auditStatus === 'confirmed')) {
      return {order: before};
    }
    const intent = {invoiceId: before.id, approvalHash: before.approvalHash};
    if (fundingQuote) {
      const {chainId,blockNumber,fee,amountOutUnits,amountInWei,maxInputWei,expiresAt} = fundingQuote;
      intent.uniswapQuote = {chainId,blockNumber,fee,amountOutUnits,amountInWei,maxInputWei,expiresAt};
    }
    if (before.state !== 'settled') {
      const {order} = await market.reserveSettlement(id, intent);
      if (order.state !== 'settling') return {order};
      if (mode === 'demo') {
        const reference = 'local-' + createHash('sha256').update(order.id).digest('hex').slice(0, 12);
        const receipt = {mode, simulated: true, verified: false, reference, amountUnits: order.amountUnits,
          recipient: order.recipient, approvalHash: order.approvalHash};
        return {order: await market.finishSettlement(id, receipt)};
      }
    }
    // The adapter persists signed network IDs and independently reconciles payment and audit.
    const hedera = await getHedera();
    const result = await hedera.settle({...intent, recipient: before.recipient, amountMicro: before.amountUnits});
    if (result.status === 'failed') {
      const order = await market.releaseFailedSettlement(id, {finalFailure:true,
        transactionId:result.transactionId, approvalHash:before.approvalHash});
      return {order, settlement:result, networkError:'Hedera reported a failed transaction.'};
    }
    if (result.status !== 'confirmed') return {order: await market.get(id), settlement: result};
    const receipt = {
      ...result, mode, verified: true, simulated: false, txId: result.transactionId,
      reference: result.transactionId, approvalHash: before.approvalHash,
      amountUnits: before.amountUnits, recipient: before.recipient, tokenId: '0.0.429274'
    };
    const order = await market.finishSettlement(id, receipt);
    return {order, settlement: result};
  }
  return function settle(id, fundingQuote) {
    if (inFlight.has(id)) return inFlight.get(id);
    const ongoing = advance(id,fundingQuote).finally(() => inFlight.delete(id));
    inFlight.set(id, ongoing);
    return ongoing;
  };
}
