# Record the purchase desk in 2 minutes 45 seconds

Record the browser and terminal at normal speed, at least 720p, with your own English voice and no background music. Frame the mode label, active request and spending policy together. The sequence below uses the two read-only partner checks and local simulated settlement.

## Before recording

From a clean checkout, use Node 22.13 or newer. Leave `RAIL_MODE` unset for the local simulation. A new checkout uses an empty ledger. If rehearsing in an existing checkout, set `RAIL_DATA_DIR` to a new local directory to keep earlier receipts intact.

```sh
npm ci
npm start
```

Open `http://127.0.0.1:3000`. Prepare another terminal in the repo for `npm run verify:hedera`. For the Uniswap segment, use a reachable Base mainnet RPC, optionally set through `BASE_RPC_URL` before starting the server. No signing key is needed for either read-only check. The steps below use the default local rules planner. If you configure the optional model, show the actual planner label on screen.

| Time | Screen action | English narration |
| --- | --- | --- |
| 0:00–0:20 | Open **Purchase desk**. Show **Local simulation**, the planner, and the three limits in **Spending policy**. | “DalloPay started with payment links and receipts. Here, the buyer is an agent ordering a service. It can authorize five USDC on its own. A person can approve up to twenty-five per purchase, with forty available per day.” |
| 0:20–0:43 | Click **Podcast transcript**, enable **Settle automatically when policy permits**, then **Run agent**. Leave the live quote checkbox off. Show Ink Studio and Signal Works, the selected vendor and the local receipt. | “I need a podcast transcript. Ink Studio quotes three USDC and Signal Works asks four fifty. The agent chooses Ink Studio and completes this simulated purchase without asking me. The receipt shows the amount, recipient and local reference.” |
| 0:43–1:08 | Click **Document translation**, then **Run agent**. Point to the 12 and 15 USDC offers and **Review required**. Click **Use demo operator token**, then **Approve purchase**. Keep the order open. | “The translation is different. Even though I gave the agent a twenty-dollar budget, Atlas Language’s twelve-USDC quote crosses its own approval threshold. It stops. I can review the vendor and amount before authorizing the purchase.” |
| 1:08–1:38 | Under **Funding quote**, click **Fetch live quote**. Show **Output**, **Expected input**, **Maximum input** and **Quoted at block**. Open **View quote data** for the pool fee. | “To price this invoice in wrapped ether, the agent asks Uniswap on Base how much WETH it would take to receive exactly twelve USDC. The quote records a block and bounds the input. A wallet would need to sign to execute a swap. Hedera has a separately funded treasury.” |
| 1:38–2:00 | Click **Simulate settlement**. Show **Local simulation receipt** and **Order history**. Run **Over-limit render** and show **Blocked**. | “Approval lets me settle the translation locally. The order history keeps that decision with the receipt. A thirty-five-USDC film render is over the hard limit. Even with a forty-USDC buyer budget, this request is blocked.” |
| 2:00–2:28 | In the terminal, run `npm run verify:hedera`. Zoom in on the public token ID and six decimals. Show the HTS transfer, the receipt check and the HCS audit in `src/hedera.mjs`. | “This live read verifies the testnet USDC token on Hedera. The payment adapter transfers the approved amount, verifies both token legs against the invoice, and records an audit message on a consensus topic. This recording shows the token check and the implementation. The local receipt is simulation evidence.” |
| 2:28–2:45 | Show the `npm test` summary from this checkout, then `docs/provenance.md`. | “The tests exercise policy decisions, quote limits and settlement retries. The repository identifies the earlier DalloPay work and this pre-event prototype, including where AI assisted development.” |

If the RPC fails during recording, show the returned error and the dated read-only evidence in `docs/uniswap.md`. Describe that evidence as an expired quote for **one** USDC. The current twelve-USDC invoice has a live quote only when the request succeeds. If the Hedera Mirror Node is unreachable, show the adapter tests and label those results as offline verification.

A funded Hedera testnet recording can replace the local settlement segment after the operator and merchant are configured. Record the actual transaction ID and HCS sequence, then open the returned HashScan and Mirror Node links. Keep operator tokens and signing keys out of the capture. The voiceover about a pre-event baseline should change only when a real in-event contribution and its commit range exist.
