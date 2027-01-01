# Bitpont SDK for JavaScript and TypeScript

Read market data and integrate the [Bitpont API](https://www.bitpont.com/developers/api-reference/) from Node.js. The JavaScript client and matching declarations ship together. No runtime dependencies.

[See the GMX response on Bitpont.com](https://www.bitpont.com/api/v1/read/gmx.markets) before you install the client. Check `state`, `freshness` and `observedAt` first, then compare the network and market addresses with the example below. [API quickstart](https://www.bitpont.com/developers/quickstart/) · [Access limits](https://www.bitpont.com/developers/free-access/) · [Connect an AI agent](https://www.bitpont.com/help/ai-agents/connect-bitpont-mcp/)

## Read your first market

Use Node.js 24 or newer and Git. [Version 0.1.1](https://github.com/bitpont/sdk-js/releases/tag/v0.1.1) checks redirects and HTTP 206 responses, [validates batch results and detects stalled pagination](#batch-reads-and-pagination-in-this-checkout).

```sh
npm install github:bitpont/sdk-js#v0.1.1
npm ls @bitpont/sdk
```

Check that npm reports `0.1.1` and commit the updated lockfile. The [changelog](CHANGELOG.md) covers upgrades from the previous release.

Save this as `markets.mjs`, then run `node markets.mjs`. Public market discovery requires no API key or wallet.

```js
import { BitpontClient } from '@bitpont/sdk'

const api = new BitpontClient({ publicAccess: true, retries: 0 })
const result = await api.read('gmx.markets', {})
console.log(result.state, result.freshness, result.observedAt)
if (result.resource === 'gmx.markets' && result.state === 'available' &&
    result.freshness === 'observed' && Number.isSafeInteger(result.observedAt) &&
    result.observedAt > 0) console.log(result.data.network)
```

The [complete example](examples/markets.mjs) prints network, symbol, address and observation time for each available market. In a checkout, run `node examples/markets.mjs` to make one public request. A market symbol alone can refer to several addresses.

## Try another market

Use the same client for any one of these public reads. The browser links return the corresponding Bitpont JSON. For time-sensitive uses, inspect the observation time and the freshness of the underlying rows as well as the response state.

| Task | Live response | JavaScript |
|---|---|---|
| Identify collateral on Base | [Morpho](https://www.bitpont.com/api/v1/read/morpho.markets?network=base) | `await api.read('morpho.markets', {network: 'base'})` |
| Look up a reserve on Ethereum | [Aave](https://www.bitpont.com/api/v1/read/aave.reserve?network=ethereum) | `await api.read('aave.reserve', {network: 'ethereum'})` |
| Check maturities | [Pendle](https://www.bitpont.com/api/v1/read/pendle.markets?network=ethereum&expired=0) | `await api.read('pendle.markets', {network: 'ethereum', expired: '0'})` |
| Inspect vaults on Solana | [Jupiter Lend](https://www.bitpont.com/api/v1/read/jupiter-lending.vaults) | `await api.read('jupiter-lending.vaults')` |
| Match perpetuals by market key | [Hyperliquid](https://www.bitpont.com/api/v1/read/hyperliquid.markets?kind=perp) | `await api.read('hyperliquid.markets', {kind: 'perp'})` |

Use the [resource catalog](https://www.bitpont.com/api/v1/resources) for parameters and pagination. Check [request limits](https://www.bitpont.com/developers/free-access/) before scheduling calls.

## Check SOL-PERP and a Solana USDC shortfall

The [SOL-PERP ticket on Bitpont](https://www.bitpont.com/perps/markets/sol-perp/) uses Phoenix. Its program and market account distinguish it from other Solana perpetuals, including the Velocity data returned by `solana-perps.markets`. The [example](examples/sol-perp.mjs) checks the [Phoenix exchange snapshot](https://docs.phoenix.trade/api/exchange/get-exchange-snapshot) and [latest SOL stats](https://docs.phoenix.trade/api/exchange/get-latest-market-stats-by-symbol) directly. These two public requests carry no Bitpont headers. The example rejects data older than 30 seconds and stops if the program, account, USDC mint or reviewed contract terms change.

The example also reads Bitpont's live ticket and matches the contract identifier and exchange program before offering a quote. If the page changes and those checks fail, review the market again. Phoenix access may be restricted. Check eligibility before funding. The [Bitpont fee schedule](https://www.bitpont.com/fees/#section-5) lists a 0.02% fee on filled value for Solana perpetuals, separate from venue charges and funding. Check current terms on the ticket.

Run either command in this checkout with Node.js 24.2 or newer.

```sh
# Market identity, mark and oracle prices, signed hourly funding and account access restrictions
node examples/sol-perp.mjs

# Target 100 USDC in the Solana wallet, current balance 25, proposed Arbitrum input 80
node examples/sol-perp.mjs --quote 100 25 80

# The wallet already meets the target. Check the market without a bridge quote.
node examples/sol-perp.mjs --quote 100 100 0
```

In the second example the wallet needs 75 USDC. Only a positive gap triggers a [Bitpont bridge quote](https://www.bitpont.com/bridge/arbitrum/usdc/solana/usdc/). The SDK sends the proposed input, route and slippage setting. The target and balance stay local. For integrations, import `reviewSolPerp` from the example and pass `{ targetUsdc: '100', walletUsdc: '25', sendUsdc: '80' }` to avoid putting balances in shell history.

Compare `bridge.minimumUsdc` with `walletGapUsdc` before expiry. The minimum already reflects the included fee. Budget for any additional ETH fee and gas separately. A zero remaining gap only means the quoted minimum covers the planned wallet balance. Check Phoenix access and [trading costs](https://www.bitpont.com/fees/#section-5) before moving funds. Confirm receipt in your own wallet, keep SOL for fees and review the [separate USDC deposit](https://www.bitpont.com/perps/learn/usdt-collateral/). The example never connects a wallet, computes required margin or submits a transfer or order.

## Explore yield on Base

Select **Base** in [Bitpont Earn](https://www.bitpont.com/earn/explore/). To inspect the market data in Node.js, reuse `api` from the first example and call `await api.read('earn.opportunities', { network: 'base', limit: '5' })`.

[Open the same API request](https://www.bitpont.com/api/v1/read/earn.opportunities?network=base&limit=5). Check `state`, `freshness`, `observedAt` and `data.stale` first. In `data.rows`, match the protocol and token address before comparing `baseApy` and `rewardApy`. A missing incentive rate is unknown. [Compare returns after costs](https://www.bitpont.com/help/ai-agents/compare-earn-yield-and-costs/) over your intended holding period.

## Check a USDC invoice in your browser

Review a USDC bridge from Arbitrum to [Base](https://www.bitpont.com/bridge/arbitrum/usdc/base/usdc/#bridgeTicket), [Ethereum](https://www.bitpont.com/bridge/arbitrum/usdc/ethereum/usdc/#bridgeTicket), [Polygon](https://www.bitpont.com/bridge/arbitrum/usdc/polygon/usdc/#bridgeTicket), [Avalanche](https://www.bitpont.com/bridge/arbitrum/usdc/avalanche/usdc/#bridgeTicket) or [Solana](https://www.bitpont.com/bridge/arbitrum/usdc/solana/usdc/#bridgeTicket) on Bitpont. Enter the amount there for a fresh quote.

To compare the minimum with a private payment target, run `node examples/bridge-invoice/server.mjs` from the repository root with Node.js 24.2+. Open the local URL and request an estimate. The [invoice example](examples/bridge-invoice/) checks the direct deBridge recipient, referral code and positive Bitpont fee amount. When the estimate expires, the amounts clear and the selected market stays available. The target stays in your browser.

## Hosted API in this checkout

The client sends requests to `https://www.bitpont.com/api/v1` and refuses redirects. Omit `baseUrl` or pass that exact URL with an optional trailing slash. The client exposes the canonical URL as a read-only property. Alternate hosts, proxies supplied as base URLs and loopback servers are no longer supported. These checks apply to this client. Services that accept requests must enforce their own access and fee rules.

For offline tests, pass a trusted `fetchImpl` when constructing the client. The function receives request headers and bodies and can perform network operations itself. Use synthetic keys and workspaces, keep test doubles out of production, and omit this option for live use. The transport is fixed after construction.

For swaps and bridges, review the [current route fees](https://www.bitpont.com/fees/) and minimum received on the exact quote before wallet approval. Stop if required terms are missing or change during preparation.

## Handle responses

- `read()` and `pages()` check each successful response against the requested resource and the [ReadResult schema](https://www.bitpont.com/api/v1/openapi.json). A mismatched resource or malformed result raises `BitpontApiError` with code `INVALID_RESPONSE` before the SDK returns that page. Valid `partial` and `stale` results remain available for inspection.
- Check `state` before using data. Check `observedAt` against your freshness needs, including when a response was cached. Keep amounts in base units as strings.
- Inspect `BitpontApiError.code`, `status`, `requestId` and `retryAfterSeconds` for failures. The default allows one retry for eligible reads after explicitly retryable HTTP 429, 502, 503 or 504 responses.
- Keep API keys on the server. Public mode generates a private workspace identifier. Avoid logging request headers. Review [permissions and recovery](https://www.bitpont.com/developers/errors/) before using account operations. If a submission loses its acknowledgement, look up the original ticket or transaction before taking any further action.

## Batch reads and pagination in this checkout

Use `batch()` for one to six reads in a single request. For up to 120 reads, use `batches()` to process each group of six as it arrives or `batchAll()` to collect the results in order. A malformed response raises `INVALID_RESPONSE`. Valid item errors and partial or stale data remain available with `complete: false`.

Give each request in `batch()`, `batches()` or `batchAll()` a unique string `id`, a string `resource` and a `params` object. As in `read()`, use strings for parameter values except for the optional boolean `credit` flag on `aave.account`.

In this checkout, `pages()` preserves the server's continuation before yielding a result. Editing a returned object cannot change the next request. Repeated, malformed or backward positions and changes of pagination field raise `PAGINATION_STALLED` when you ask for the next page. Keep the pages already received and use the error's `requestId` to investigate. No additional request is sent for the rejected position.

Page numbers increase within the [resource limits](https://www.bitpont.com/api/v1/resources). The maximum is 1,000 for `evm-wallet.balances`, 100 for `evm-limit.orders` and 10,000 for the other numbered resources. The SDK compares decimal `skip` offsets exactly, including values larger than JavaScript's safe integer range. Cursor strings remain opaque.

## Develop

```sh
node --test
npm ci --ignore-scripts
npm run typecheck
```

Runtime tests use a mock transport. Type checking uses TypeScript 5.9.3. This checkout adapts the [published SDK](https://www.bitpont.com/developers/sdk/) with the batch validation and pagination fixes described above. Package versions track releases of this repository independently of the API revision.

Read the [integration license](LICENSE) and [contributor guide](CONTRIBUTING.md).
