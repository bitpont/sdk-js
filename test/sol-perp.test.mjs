import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewSolPerp } from '../examples/sol-perp.mjs'

const market = '71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2'
const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const arb = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
const plan = { targetUsdc: '100', walletUsdc: '25', sendUsdc: '76' }

function fixture() {
  const now = Date.now()
  const exchange = { programId: 'EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih',
    usdcMint: mint, active: true, runningState: 'active', gated: true }
  const sol = { symbol: 'SOL', assetId: 0, marketPubkey: market, marketStatus: 'active',
    isolatedOnly: false, baseLotsDecimals: 2, tickSize: 100, fundingConfig: { fundingIntervalSeconds: 3600 } }
  const snapshot = { exchange, markets: [sol], slot: 9000 }
  const stats = { symbol: 'SOL', timestamp_ms: String(now), mark_price: 50, oracle_price: 51,
    current_funding_rate: -0.003 }
  const asset = (chainId, address) => ({ chainId, address, symbol: 'USDC', isNative: false, isVerified: true, decimals: 6 })
  const quote = {
    amount: '76000000', outAmount: '75100000', minOut: '74999999', provider: 'debridge',
    source: asset('evm:42161', arb), destination: asset('solana:mainnet', mint),
    reviewUrl: '/bridge/arbitrum/usdc/solana/usdc/', submitted: false, executable: false,
    warning: null, expiresAt: now + 30000,
    fee: { basis: 'source-input', bps: 40, sourceAsset: arb, chainId: 'evm:42161',
      referralCode: 33127, recipient: '0x780f073c511C72fd49ead763F75e89a68B3075D9',
      state: 'quoted', expectedBaseUnits: '304000', settlementVerified: false },
    additionalSourceFee: { amount: '1000000000000000', decimals: 18, symbol: 'ETH' }
  }
  const calls = []
  const state = { exchange, sol, snapshot, stats, quote, calls, status: 200, date: new Date(now).toUTCString() }
  state.ticket = { '@type': 'WebPage', url: 'https://www.bitpont.com/perps/markets/sol-perp/',
    about: { name: 'SOL-PERP', identifier: market } }
  state.program = exchange.programId
  state.fetchImpl = async (url, opts) => {
    calls.push(url)
    assert.equal(opts.redirect, 'error')
    if (url === 'https://www.bitpont.com/api/v1/agent/bridge/quote') {
      assert.equal(opts.method, 'POST')
      assert.deepEqual(JSON.parse(opts.body), { sourceChain: 'evm:42161', from: arb,
        destinationChain: 'solana:mainnet', to: mint, amount: '76000000', slippageBps: 50 })
      return Response.json({ resource: 'agent.bridgeQuote', state: 'available', servedAt: now,
        freshness: 'unknown', data: quote })
    }
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.cache, 'no-store')
    assert.equal(opts.headers, undefined)
    assert.equal(opts.body, undefined)
    if (url === 'https://www.bitpont.com/perps/markets/sol-perp/') {
      return new Response('<script type="application/ld+json">' + JSON.stringify({ '@graph': [state.ticket] }) +
        '</script><code>' + state.program + '</code>')
    }
    const data = new Map([
      ['https://perp-api.phoenix.trade/v1/exchange/snapshot', snapshot],
      ['https://perp-api.phoenix.trade/v1/market/SOL/stats/latest', stats]
    ]).get(url)
    assert.ok(data)
    return Response.json(data, { headers: { Date: state.date }, status: state.status })
  }
  return state
}

test('market-only and already funded wallets skip the bridge', async () => {
  for (const walletUsdc of [undefined, '100', '101']) {
    const stub = fixture()
    const result = await reviewSolPerp(walletUsdc ? { ...plan, walletUsdc } : undefined, stub)
    assert.equal(stub.calls.length, 3)
    assert.equal(result.marketUrl, 'https://www.bitpont.com/perps/markets/sol-perp/')
    assert.equal(result.marketAccount, market)
    assert.equal(result.accessGated, true)
    assert.equal(result.hourlyFundingPct, -0.003)
    assert.equal(result.walletGapUsdc, walletUsdc ? '0.00' : undefined)
    assert.equal(result.bridge, undefined)
  }
})

test('a funded wallet can propose zero input without requesting a bridge quote', async () => {
  for (const [walletUsdc, sendUsdc] of [['100', '0'], ['100.000001', '0.000000']]) {
    const stub = fixture()
    const result = await reviewSolPerp({ ...plan, walletUsdc, sendUsdc }, stub)
    assert.equal(result.walletGapUsdc, '0.00')
    assert.equal(result.bridge, undefined)
    assert.equal(stub.calls.length, 3)
    assert.ok(stub.calls.every(url => !url.includes('/bridge/quote')))
  }
})

test('zero cannot cover a one-unit shortfall and invalid inputs still fail before any request', async () => {
  for (const [walletUsdc, sendUsdc] of [
    ['99.999999', '0'], ['99.999999', '0.000000'], ['100', 0], ['100', '00'],
    ['100', '0.0000000'], ['100', '0e0'], ['100', '-1'], ['100', undefined]
  ]) {
    const stub = fixture()
    await assert.rejects(reviewSolPerp({ ...plan, walletUsdc, sendUsdc }, stub))
    assert.equal(stub.calls.length, 0)
  }
})

test('compare only the minimum to the private wallet gap, preserving one micro-USDC', async () => {
  const stub = fixture()
  const result = await reviewSolPerp(plan, stub)
  assert.equal(stub.calls.length, 4)
  assert.equal(result.walletGapUsdc, '75.00')
  assert.equal(result.bridge.minimumUsdc, '74.999999')
  assert.equal(result.bridge.remainingGapUsdc, '0.000001')
  assert.equal(result.bridge.includedFeeUsdc, '0.304')
  assert.equal(result.bridge.additionalFeeEth, '0.001')
  assert.equal(result.bridge.reviewUrl, 'https://www.bitpont.com/bridge/arbitrum/usdc/solana/usdc/')
  const covered = await reviewSolPerp({ ...plan, targetUsdc: '74', walletUsdc: '0' }, fixture())
  assert.equal(covered.bridge.remainingGapUsdc, '0.00')
})

test('invalid inputs never trigger network calls', async () => {
  const stub = fixture()
  for (const bad of [{ walletUsdc: 0 }, { walletUsdc: '0.0000001' }, { targetUsdc: '0' }, { sendUsdc: '1e2' }]) {
    await assert.rejects(reviewSolPerp({ ...plan, ...bad }, stub))
  }
  assert.equal(stub.calls.length, 0)
})

test('reject mixed venues, changed terms and stale data before quoting', async () => {
  for (const change of [
    s => s.ticket.about.identifier = 'wrong', s => s.ticket.about.name = 'SOL',
    s => s.ticket.url = 'https://example.org/', s => s.program = 'other',
    s => s.exchange.programId = 'another-program', s => s.exchange.usdcMint = mint.toLowerCase(),
    s => s.exchange.active = false, s => s.sol.marketPubkey = 'another-market',
    s => s.sol.marketStatus = 'reduceOnly', s => s.sol.isolatedOnly = true,
    s => s.sol.tickSize = 10, s => s.sol.assetId = 1, s => s.snapshot.markets.push(s.sol),
    s => s.stats.symbol = 'BTC', s => s.stats.current_funding_rate = null,
    s => s.stats.timestamp_ms = String(Date.now() - 60000), s => s.date = new Date(0).toUTCString(),
    s => s.stats.timestamp_ms = String(Date.now() + 60000), s => s.status = 206
  ]) {
    const stub = fixture()
    change(stub)
    await assert.rejects(reviewSolPerp(plan, stub), /Phoenix/)
    assert.equal(stub.calls.length, 3)
  }
})

test('reject expired or inconsistent Bitpont estimates', async () => {
  for (const change of [
    q => q.expiresAt = Date.now() - 1, q => q.destination.isVerified = false,
    q => q.destination.address = mint.toUpperCase(), q => q.fee.expectedBaseUnits = '1',
    q => q.minOut = '75100001', q => q.submitted = true
  ]) {
    const stub = fixture()
    change(stub.quote)
    await assert.rejects(reviewSolPerp(plan, stub), /No matching|Unverified/)
  }
})
