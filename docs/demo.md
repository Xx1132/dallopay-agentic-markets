# Record the purchase desk in 2 minutes 45 seconds

Record the browser and terminal at normal speed, at least 720p, with your own English voice and no background music. Frame the mode label, active request and spending policy together. The sequence below uses local simulated settlement, the two read-only partner checks, and the MCP adapter added during the event.

## Before recording

From a clean checkout, use Node 22.13 or newer. Leave `RAIL_MODE` unset for the local simulation. A new checkout uses an empty ledger. If rehearsing in an existing checkout, set `RAIL_DATA_DIR` to a new local directory to keep earlier receipts intact.

```sh
npm ci
npm start
```

Open `http://127.0.0.1:3000`. Prepare another terminal in the repo for `npm run verify:hedera`. For the Uniswap segment, use a reachable Base mainnet RPC, optionally set through `BASE_RPC_URL` before starting the server. No signing key is needed for either read-only check. The steps below use the default local rules planner. If you configure the optional model, show the actual planner label on screen.

For the MCP segment, add the adapter to an MCP client before recording (the README shows the Claude Desktop and Cursor configuration) and restart the client so it lists the six `dallopay-purchase-desk` tools. Keep the desk running: the adapter talks to it at `http://127.0.0.1:3000`.

| Time | Screen action | English narration |
| --- | --- | --- |
| 0:00–0:18 | Open **Purchase desk**. Show **Local simulation**, the planner, and the three limits in **Spending policy**. | “DalloPay started with payment links and receipts. Here, the buyer is an agent ordering a service. It can authorize five USDC on its own. A person can approve up to twenty-five per purchase, with forty available per day.” |
| 0:18–0:36 | Click **Podcast transcript**, enable **Settle automatically when policy permits**, then **Run agent**. Leave the live quote checkbox off. Show Ink Studio and Signal Works, the selected vendor and the local receipt. | “For a podcast transcript, Ink Studio quotes three USDC and Signal Works four fifty. The agent picks Ink Studio and completes this simulated purchase on its own.” |
| 0:36–0:55 | Click **Document translation**, then **Run agent**. Point to the 12 and 15 USDC offers and **Review required**. Click **Use demo operator token**, then **Approve purchase**. Keep the order open. | “The translation costs twelve USDC, above the agent's own limit. It stops, and I review the vendor and amount before approving.” |
| 0:55–1:15 | Under **Funding quote**, click **Fetch live quote**. Show **Output**, **Expected input**, **Maximum input** and **Quoted at block**. | “To price the invoice in wrapped ether, the agent asks Uniswap on Base how much WETH buys exactly twelve USDC. The quote records a block and caps the input. A wallet would still have to sign a swap.” |
| 1:15–1:30 | Click **Simulate settlement**. Run **Over-limit render** and show **Blocked**. | “Approval lets me settle the translation locally. A thirty-five-USDC film render is over the hard limit, so it is blocked.” |
| 1:30–2:05 | Switch to the MCP client. Ask: “Use the DalloPay purchase desk to buy a document translation, budget 20 USDC.” Show the `get_spending_policy` and `request_purchase` tool calls and the **awaiting_approval** result. Switch to the desk and click **Refresh** under **Recent requests**: the new order appears. Select it, then **Approve purchase**. Back in the client, ask it to settle; show `settle_purchase` returning **settled**. | “New during the event: an MCP server. Any MCP client, like this assistant, can now use the desk as tools. The agent requests the translation, and the desk's policy holds it for review. The adapter has no approval tool, so I approve in the desk. Then the agent settles it.” |
| 2:05–2:30 | In the terminal, run `npm run verify:hedera`. Zoom in on the token ID and six decimals. Show the HTS transfer and the HCS audit in `src/hedera.mjs`. If a funded testnet run exists, open its HashScan transaction and HCS message instead. | “This live read verifies Circle's testnet USDC on Hedera. The adapter sends the approved amount, checks both token legs against the invoice and records an audit message on a consensus topic.” |
| 2:30–2:45 | Show the `npm test` summary, then the compare link in `docs/provenance.md`. | “Forty-five tests cover policy, quotes, settlement retries and the MCP adapter. The provenance file separates the pre-event prototype from this event's change and says where AI helped.” |

If the RPC fails during recording, show the returned error and the dated read-only evidence in `docs/uniswap.md` and `docs/provenance.md`. If the Hedera Mirror Node is unreachable, show the adapter tests and label those results as offline verification. If the MCP client is not set up, run the same tool calls from a terminal MCP client and say so.

A funded Hedera testnet recording can replace the local settlement after the operator and merchant are configured (`npm run setup:hedera`, then `npm run start:testnet`). Record the actual transaction ID and HCS sequence, then open the returned HashScan and Mirror Node links. The in-event testnet run can be shown instead: [HTS payment](https://hashscan.io/testnet/transaction/0.0.11746207-1796477801-565778489) and [HCS audit message](https://hashscan.io/testnet/transaction/0.0.11746207-1796477807-806850313). Keep operator tokens and signing keys out of the capture.
