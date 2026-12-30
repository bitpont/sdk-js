# USDC invoice check

A customer wants to send 100 USDC from Arbitrum. Will the quoted minimum on the invoice's network cover a 99.50 USDC invoice? Compare the two amounts locally, change the target without another API call and open the matching [Base](https://www.bitpont.com/bridge/arbitrum/usdc/base/usdc/), [Ethereum](https://www.bitpont.com/bridge/arbitrum/usdc/ethereum/usdc/), [Polygon](https://www.bitpont.com/bridge/arbitrum/usdc/polygon/usdc/), [Avalanche](https://www.bitpont.com/bridge/arbitrum/usdc/avalanche/usdc/) or [Solana](https://www.bitpont.com/bridge/arbitrum/usdc/solana/usdc/) route for review.

## Run locally

Use Node.js 24.2 or newer and the current repository checkout. No install, API key, wallet or hosted service of your own is needed.

```sh
git clone https://github.com/bitpont/sdk-js.git
cd sdk-js
node examples/bridge-invoice/server.mjs
```

Open the loopback address printed in the terminal. Choose the network the invoice actually accepts. The example uses native, six-decimal USDC on each destination, not bridged USDC.e or a token selected by ticker alone. **Open USDC route on Bitpont** takes you straight to the selected market, even before you request a quote. Enter the amount on Bitpont to review current terms, including any applicable fees and the exact recipient. Bitpont is an external service and may earn a fee. Review destination gas needs separately. On Solana, check the exact case-sensitive USDC mint and the receiving wallet's SOL reserve.

Select **Request estimate** to make one public SDK request. Try changing just the invoice target, then change the send amount. The second change clears the quote. An expired or unavailable quote also clears the amounts and keeps the selected route available. Stop the local server with Ctrl+C.

## Read the result

- The comparison uses the destination minimum, in millionths of a USDC. If the minimum is 99.499999 USDC, a 99.50 target is short by 0.000001 USDC, even if the estimated output is higher.
- The example checks the [published direct deBridge fee](https://www.bitpont.com/fees/), including the EVM recipient and referral code 33127. It shows the Bitpont input fee separately. Do not subtract it again from the quoted minimum. An additional ETH fee and network gas are separate from the USDC comparison.
- A quote can have a valid expiry time and unknown observation freshness. Review the current route, token addresses, recipient and fees on Bitpont. The link opens a market page. It carries no invoice or wallet data and does not lock the quote.
- This example handles direct deBridge quotes only. It stops on warnings, mismatched token identities, unexpected fees and expired responses. If no direct quote is available, the app leaves the amounts blank. A quote provides no proof of payment.

## Adapt the code

[server.mjs](server.mjs) binds to 127.0.0.1 and calls the Node SDK. Keep it local. It accepts a send amount and one of five destinations. The invoice target stays in the browser. The server sends no source wallet, recipient or invoice metadata. [routes.mjs](routes.mjs) shares the fixed destination identities and hosted links with the form. [quote.mjs](quote.mjs) checks the source, destination, amount and fee terms before returning display fields. [amounts.mjs](amounts.mjs) performs the comparison with integers.

Check the [issuer's USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) before changing a network. Run `node --test test/bridge-invoice.test.mjs` from the repository root for offline examples of shortfalls, unavailable routes and rate limits.

## Inspect the matching MCP tool

[Connect a client](https://www.bitpont.com/help/ai-agents/connect-bitpont-mcp/) to `https://www.bitpont.com/api/v1/mcp`. Keep tool approvals on. The bridge quote tool can accept wallet-bound inputs, so use this schema-only exercise.

> Use bitpont_getToolSchema with `{"name":"bitpont_bridgeQuote"}` to inspect the named operation. Show the required inputs, units and optional wallet fields. Stop after inspecting the schema. Do not call a dispatcher, request a quote or prepare a transaction.

The bare endpoint advertises 15 discovery and planning tools. If your client needs named operations, use `?catalog=full` and inspect the tool in the 1,253-tool catalogue across 32 pages. The explicit compact profile uses `bitpont_getTool` instead.

[API reference](https://www.bitpont.com/developers/api-reference/) · [Discuss a payments integration](https://www.bitpont.com/business/#partner-start)
