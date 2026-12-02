const $ = (id) => document.getElementById(id);
const state = { config: null, orders: [], order: null, busy: false, funding: null, pendingRequest: null };
const labels = {
  approved: "Approved", awaiting_approval: "Review required", blocked: "Blocked",
  rejected: "Rejected", settling: "Settling", settled: "Settled", expired: "Expired",
};
const color = {approved:"good", settled:"good", awaiting_approval:"warn", settling:"warn", blocked:"bad", rejected:"bad", expired:"neutral"};
const humanize = (text) => String(text || "").replaceAll("_", " ").replaceAll("-", " ");
function el(name, value, className) {
  const node = document.createElement(name);
  if (value != null) node.textContent = String(value);
  if (className) node.className = className;
  return node;
}
function units(raw, decimals = 6) {
  if (!/^\d+$/.test(String(raw))) return "—";
  const text = BigInt(raw).toString().padStart(decimals + 1, "0");
  const fraction = text.slice(-decimals).replace(/0+$/, "");
  return text.slice(0, -decimals) + (fraction ? "." + fraction : "");
}
const money = (value) => value == null ? "—" : units(value) + " USDC";
function inputUnits(text) {
  const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(String(text).trim());
  if (!match) throw new Error("Enter a positive USDC price, with up to six decimal places.");
  const value = BigInt(match[1]) * 1000000n + BigInt((match[2] || "").padEnd(6, "0"));
  if (value < 1n) throw new Error("Maximum price must be greater than zero.");
  return value.toString();
}
function notify(message, error = false) {
  $("notice").hidden = !message;
  $("notice").classList.toggle("error", error);
  $("notice").textContent = message || "";
}
async function api(path, {body, token} = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (body !== undefined && state.config?.mode === "hedera-testnet" && $("agent-key").value && !token) headers["x-agent-token"] = $("agent-key").value;
  if (token) headers["x-operator-token"] = token;
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers, cache:"no-store", body:body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Request failed (" + response.status + ").");
  return result;
}
function controls() {
  const order = state.order;
  const ready = Boolean(state.config) && !state.busy;
  $("run").disabled = !ready;
  $("refresh").disabled = state.busy;
  $("approve").disabled = $("reject").disabled = $("settle").disabled = !ready;
  $("quote").disabled = !ready || !order?.selected || !["approved", "awaiting_approval"].includes(order.status);
  $("use-demo").disabled = !ready;
  document.querySelectorAll(".examples button,.history-button").forEach((button) => { button.disabled = !ready; });
}
async function operation(action) {
  if (state.busy) return;
  state.busy = true;
  notify("");
  controls();
  try {
    await action();
  } catch (error) {
    notify(error.message || "Could not complete the request.", true);
  } finally {
    state.busy = false;
    controls();
  }
}
function renderConfig() {
  const config = state.config;
  const demo = config.mode === "demo";
  $("connection").textContent = demo ? "Local simulation" : "Hedera testnet";
  $("live-agent-access").hidden = demo;
  $("spent").textContent = money(config.spentUnits);
  $("reserved").textContent = money(config.reservedUnits);
  $("auto-limit").textContent = money(config.policy?.autoApproveUnits);
  $("order-limit").textContent = money(config.policy?.perOrderLimitUnits);
  $("day-limit").textContent = money(config.policy?.dailyLimitUnits);
  $("planner").textContent = typeof config.planner === "string" ? humanize(config.planner) : "";
  $("demo-token-help").hidden = !(demo && config.demoOperatorToken);
  $("settle").textContent = demo ? "Simulate settlement" : "Settle on Hedera testnet";
  $("settle-note").textContent = demo ? "Simulation records a local receipt without broadcasting a transaction." : "The configured testnet account will pay this approved order from its Hedera balance.";
  $("audit-network").textContent = demo ? "Simulation" : "Hedera testnet";
}
function renderHistory() {
  const root = $("history");
  root.replaceChildren();
  if (!state.orders.length) root.append(el("p","No purchase requests yet.","empty"));
  const orders = [...state.orders].sort((a,b) => {
    const ts = (item) => typeof item.createdAt === "number" ? item.createdAt : Date.parse(item.createdAt) || 0;
    return ts(b) - ts(a);
  });
  for (const order of orders.slice(0, 10)) {
    const button = el("button",null,"history-button");
    button.type = "button";
    button.setAttribute("aria-current", order.id === state.order?.id ? "true" : "false");
    button.append(el("span", order.goal || order.id), el("span",labels[order.status] || humanize(order.status),"small-status"));
    button.addEventListener("click",() => operation(async () => {
      const result = await api("/api/orders/" + encodeURIComponent(order.id));
      select(result.order);
      $("decision-title").scrollIntoView({block:"nearest"});
    }));
    root.append(button);
  }
}
function detailList(rows) {
  const list = el("dl",null,"detail-list");
  for (const [name, value] of rows) {
    if (value == null || value === "") continue;
    const row = el("div");
    const dd = el("dd");
    if (value instanceof Node) dd.append(value); else dd.textContent = String(value);
    row.append(el("dt",name),dd);
    list.append(row);
  }
  return list;
}
function jsonDetails(label,data) {
  const details = el("details");
  details.append(el("summary", label), el("pre",JSON.stringify(data,null,2)));
  return details;
}
function explorerLink(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const hashscan = parsed.hostname === "hashscan.io" && parsed.pathname.startsWith("/testnet/");
    const mirror = parsed.hostname === "testnet.mirrornode.hedera.com" && parsed.pathname.startsWith("/api/v1/");
    if (!hashscan && !mirror) return null;
    const link = el("a", hashscan ? "Open in HashScan ↗" : "Open in Mirror Node ↗");
    link.href = parsed.href;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    return link;
  } catch { return null; }
}
function renderEvidence(order) {
  const root = $("evidence");
  root.replaceChildren();
  const receipt = order.receipt;
  if (receipt) {
    const simulated = receipt.mode === "demo" || state.config?.mode === "demo";
    const verified = !simulated && receipt.verified === true;
    root.append(el("h3",simulated ? "Local simulation receipt" : verified ? "Verified testnet receipt" : "Testnet evidence pending"));
    root.append(detailList([
      ["Receipt reference",receipt.reference], ["Amount",money(order.amountUnits)],
      ["Recipient",order.selected?.recipient], ["Transaction ID",simulated ? null : receipt.txId],
      ["HCS audit",receipt.auditStatus], ["HCS transaction",receipt.audit?.transactionId], ["HCS topic message",simulated ? null : explorerLink(receipt.audit?.mirrorUrl)], ["Network evidence",simulated ? null : explorerLink(receipt.explorerUrl)],
    ]));
    if (simulated) root.append(el("p","This receipt identifies a local demonstration. No transaction was sent to Hedera.","meta"));
  } else {
    root.append(el("p","No settlement receipt for this request.","empty"));
  }
  if (Array.isArray(order.events) && order.events.length) {
    const details = el("details");
    details.open = true;
    details.append(el("summary","Order history"));
    const list = el("ol",null,"events");
    for (const event of order.events) {
      const item = el("li");
      const at = event.at ?? event.timestamp;
      if (at != null && !isNaN(new Date(at).getTime())) {
        const t = el("time",new Date(at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"}));
        t.dateTime = new Date(at).toISOString();
        item.append(t);
      }
      const message = typeof event === "string" ? event : event.detail || event.message || event.reason || humanize(event.state || event.type || event.status || event.event);
      item.append(document.createTextNode(message));
      list.append(item);
    }
    details.append(list);
    root.append(details);
  }
}
function renderOrder() {
  const order = state.order;
  if (!order) return;
  const badge = $("state-badge");
  badge.textContent = labels[order.status] || humanize(order.status);
  badge.className = "badge " + (color[order.status] || "neutral");
  const root = $("result-body");
  root.replaceChildren(el("div",order.goal,"order-title"),el("p",order.id,"order-ref"));
  const reason = order.reason || order.events?.at(-1)?.detail;
  if (reason) root.append(el("p",reason,"reason"));
  const quotes = Array.isArray(order.quotes) ? order.quotes : [];
  if (quotes.length) {
    root.append(el("h3","Vendor quotes"));
    const list = el("div",null,"quotes");
    for (const offer of quotes) {
      const row = el("div",null,"quote-row");
      const left = el("div");
      const name = el("span",offer.vendor || offer.name || "Vendor","vendor");
      left.append(name);
      if (order.selected && offer.vendor === order.selected.vendor && offer.amountUnits === order.selected.amountUnits)
        left.append(el("span","Selected","choice"));
      if (offer.name && offer.name !== offer.vendor) left.append(el("p",offer.name,"meta"));
      row.append(left,el("span",money(offer.amountUnits),"price"));
      list.append(row);
    }
    root.append(list);
  }
  $("approval-panel").hidden = order.status !== "awaiting_approval";
  const auditPending = order.status === "settled" && order.receipt?.mode === "hedera-testnet" && order.receipt.auditStatus !== "confirmed";
  $("settle-panel").hidden = order.status !== "approved" && order.status !== "settling" && !auditPending;
  $("settle-preflight-choice").hidden = order.status !== "approved";
  if (order.status === "settling" || auditPending) {
    $("settle").textContent = "Reconcile settlement";
    $("settle-note").textContent = "Check the recorded settlement attempt for a receipt.";
  } else {
    renderConfig();
  }
  renderEvidence(order);
  controls();
}
function renderFunding() {
  const root = $("quote-result");
  root.replaceChildren();
  if (!state.funding) return;
  const {quote,swap} = state.funding;
  root.append(detailList([
    ["Output",money(quote.amountOutUnits)], ["Expected input",units(quote.amountInWei,18) + " WETH"],
    ["Maximum input",units(quote.maxInputWei,18) + " WETH"],["Chain ID",quote.chainId],
    ["Quoted at block",quote.blockNumber], ["Pools quoted",quote.quotedPools], ["Slippage limit",quote.slippageBps == null ? null : (quote.slippageBps / 100) + "%"],
  ]));
  root.append(jsonDetails("View quote data",quote));
  if (swap) root.append(jsonDetails("View unsigned swap",swap));
}
function select(order) {
  if (state.order?.id !== order.id) {
    state.funding = null;
    $("settle-preflight").checked = false;
    $("approval-key").value = "";
    renderFunding();
  }
  state.order = order;
  state.orders = [order,...state.orders.filter((entry) => entry.id !== order.id)];
  renderOrder();
  renderHistory();
}
async function updateUsage() {
  state.config = await api("/api/config");
  renderConfig();
}
async function refresh() {
  await updateUsage();
  const {orders} = await api("/api/orders");
  state.orders = orders;
  const current = orders.find((order) => order.id === state.order?.id);
  if (current) select(current); else renderHistory();
}
$("refresh").addEventListener("click",() => operation(refresh));
document.querySelectorAll(".examples button").forEach((button) => {
  button.addEventListener("click",() => {
    $("goal").value = button.dataset.goal;
    $("budget").value = button.dataset.cap;
    $("goal").focus();
  });
});
$("automatic").addEventListener("change",() => {
  $("preflight-choice").hidden = !$("automatic").checked;
  if (!$("automatic").checked) $("preflight").checked = false;
});
$("request-form").addEventListener("submit",(event) => {
  event.preventDefault();
  operation(async () => {
    const goal = $("goal").value.trim();
    if (!goal) throw new Error("Describe the service to purchase.");
    const maxAmountUnits = inputUnits($("budget").value);
    const runAutonomously = $("automatic").checked;
    const funding = runAutonomously && $("preflight").checked ? "uniswap-quote" : undefined;
    const key = JSON.stringify([goal,maxAmountUnits,runAutonomously,funding]);
    if (state.pendingRequest?.key !== key) state.pendingRequest = {key, id:crypto.randomUUID()};
    const result = await api(runAutonomously ? "/api/agent/run" : "/api/orders",{body:{goal,maxAmountUnits,requestId:state.pendingRequest.id,funding}});
    const {order} = result;
    state.pendingRequest = null;
    select(order);
    $("settle-preflight").checked = Boolean(funding);
    if (result.funding?.quote) { state.funding = result.funding; renderFunding(); }
    await updateUsage();
    renderOrder();
    notify(result.networkError || result.settlement?.reason || ("Purchase evaluated. " + (labels[order.status] || humanize(order.status)) + "."),Boolean(result.networkError));
  });
});
$("use-demo").addEventListener("click",() => {
  if (state.config?.mode === "demo") $("approval-key").value = state.config.demoOperatorToken || "";
});
for (const action of ["approve","reject","settle"]) {
  $(action).addEventListener("click",() => operation(async () => {
    const token = action === "settle" ? null : $("approval-key").value;
    if (action !== "settle" && !token) throw new Error("Enter the operator approval token.");
    const funding = action === "settle" && state.order.status === "approved" && $("settle-preflight").checked ? "uniswap-quote" : undefined;
    const result = await api("/api/orders/" + encodeURIComponent(state.order.id) + "/" + action, {body:{funding},token});
    const {order} = result;
    $("approval-key").value = "";
    select(order);
    if (result.funding?.quote) { state.funding = result.funding; renderFunding(); }
    await updateUsage();
    renderOrder();
    notify(result.networkError || result.settlement?.reason || ("Order updated. " + (labels[order.status] || humanize(order.status)) + "."),Boolean(result.networkError));
  }));
}
$("quote").addEventListener("click",() => operation(async () => {
  state.funding = null;
  renderFunding();
  $("quote-result").append(el("p","Contacting the live quote provider…","meta"));
  try {
    state.funding = await api("/api/uniswap/quote",{body:{orderId:state.order.id}});
  } finally {
    renderFunding();
  }
}));
operation(refresh);
