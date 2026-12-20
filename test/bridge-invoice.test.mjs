import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { usdc, compareMinimum, formatUnits } from '../examples/bridge-invoice/amounts.mjs'
import { input, summarize } from '../examples/bridge-invoice/quote.mjs'
import { demoServer } from '../examples/bridge-invoice/server.mjs'

const fields = { send: '100', destination: 'base' }
const request = input(fields)
const asset = (chainId, address) => ({ chainId, address, decimals: 6, isNative: false, symbol: 'USDC' })
const now = 1700000000000
function sample(t = now) {
  return {
    resource: 'agent.bridgeQuote', state: 'available', servedAt: t, freshness: 'unknown',
    data: {
      amount: '100000000', outAmount: '99600000', minOut: '99499999', provider: 'debridge',
      quoteId: 'private-test-value', source: asset(request.sourceChain, request.from),
      destination: asset(request.destinationChain, request.to), reviewUrl: '/bridge/arbitrum/usdc/base/usdc/',
      executable: false, submitted: false, warning: null, expiresAt: t + 30000,
      fee: { basis: 'source-input', bps: 40, sourceAsset: request.from, chainId: request.sourceChain,
        referralCode: 33127, recipient: '0x780f073c511C72fd49ead763F75e89a68B3075D9',
        state: 'quoted', expectedBaseUnits: '400000', settlementVerified: false },
      additionalSourceFee: { amount: '1000000000000000', decimals: 18, symbol: 'ETH' }
    }
  }
}

test('USDC compares the minimum at six decimal places, with no second fee deduction', () => {
  const view = summarize(sample(), fields, now)
  assert.equal(view.estimate, '99.60')
  assert.equal(view.fee, '0.40')
  assert.equal(view.sourceFee, '0.001')
  assert.equal(view.freshness, 'unknown')
  assert.equal(compareMinimum(view.minimum, '99.50'), '0.000001 USDC below target')
  assert.equal(compareMinimum(view.minimum, '99.499999'), 'Quoted minimum equals the target')
  assert.equal(compareMinimum(view.minimum, '99.499998'), '0.000001 USDC above target')
  assert.equal(formatUnits(usdc('999999999.999999')), '999999999.999999')
  assert.equal(formatUnits(1n, 18), '0.000000000000000001')
})

test('fixed route, no wallet and no invoice data in the request', () => {
  assert.deepEqual(Object.keys(request).sort(), ['amount','destinationChain','from','slippageBps','sourceChain','to'])
  assert.equal(request.sourceChain, 'evm:42161')
  assert.equal(request.destinationChain, 'evm:8453')
  assert.equal(request.amount, '100000000')
  const eth = input({ ...fields, destination: 'ethereum' })
  assert.equal(eth.destinationChain, 'evm:1')
  assert.notEqual(eth.to, request.to)
  for (const send of ['0','00','1e2','1.0000001','-1','1,0','12 ','1000000000', 100, null]) {
    assert.throws(() => input({ ...fields, send }))
  }
  for (const bad of [{ destination: 'toString' },{ destination: 'arc' },{ due: '1' },{ wallet: 'anything' }]) {
    assert.throws(() => input({ ...fields, ...bad }))
  }
})

test('direct deBridge quotes must match the Bitpont EVM fee recipient and referral', () => {
  const valid = sample()
  valid.data.fee.recipient = valid.data.fee.recipient.toLowerCase()
  assert.equal(summarize(valid, fields, now).fee, '0.40')
  for (const patch of [
    { recipient: undefined }, { recipient: '0x' + '1'.repeat(40) },
    { referralCode: undefined }, { referralCode: 0 }, { referralCode: '33127' }
  ]) {
    const reply = sample()
    Object.assign(reply.data.fee, patch)
    assert.throws(() => summarize(reply, fields, now), /No matching/)
  }
})

test('direct deBridge fee must stay positive at the USDC rounding boundary', () => {
  const below = sample()
  Object.assign(below.data, { amount: '249', outAmount: '248', minOut: '247' })
  below.data.fee.expectedBaseUnits = '0'
  assert.throws(() => summarize(below, { ...fields, send: '0.000249' }, now), /No matching/)

  const first = sample()
  Object.assign(first.data, { amount: '250', outAmount: '249', minOut: '248' })
  first.data.fee.expectedBaseUnits = '1'
  assert.equal(summarize(first, { ...fields, send: '0.000250' }, now).fee, '0.000001')
})

test('only an explicit null means no additional source fee was quoted', () => {
  const reply = sample()
  reply.data.additionalSourceFee = null
  assert.equal(summarize(reply, fields, now).sourceFee, null)
  delete reply.data.additionalSourceFee
  assert.throws(() => summarize(reply, fields, now), /No matching/)
})

test('a missing or malformed warning cannot clear a quote for display', () => {
  const reply = sample()
  delete reply.data.warning
  assert.throws(() => summarize(reply, fields, now), /No matching/)
  reply.data.warning = false
  assert.throws(() => summarize(reply, fields, now), /No matching/)
})

test('an available quote cannot override failure flags on either response level', () => {
  for (const patch of [
    { expired: true }, { partial: true }, { isPartial: true }, { degraded: true },
    { state: 'partial' }, { freshness: 'stale' }, { status: 'unavailable' },
    { stale: true }, { available: false }, { error: { code: 'ROUTE_UNAVAILABLE' } }
  ]) {
    for (const nested of [false, true]) {
      const reply = sample()
      Object.assign(nested ? reply.data : reply, patch)
      assert.throws(() => summarize(reply, fields, now), /No matching/)
    }
  }
})

test('the earlier response or quote expiry limits the displayed estimate', () => {
  const reply = sample()
  reply.expiresAt = now + 5000
  const view = summarize(reply, fields, now)
  assert.equal(view.freshness, 'unknown')
  assert.equal(view.expiresAt, reply.expiresAt)
  assert.throws(() => summarize(reply, fields, reply.expiresAt), /No matching/)
  reply.expiresAt = now + 60000
  assert.equal(summarize(reply, fields, now).expiresAt, reply.data.expiresAt)
  reply.expiresAt = String(now + 5000)
  assert.throws(() => summarize(reply, fields, now), /No matching/)
})

test('withholds invalid terms, stale results and unexpected paths', () => {
  for (const patch of [
    { submitted: true }, { executable: true }, { warning: 'review' }, { stale: true },
    { minOut: '0' }, { minOut: '99999999' }, { minOut: '1e8' }, { amount: '100000001' },
    { expiresAt: now }, { expiresAt: now + 301000 }, { reviewUrl: 'https://example.org/' },
    { fee: { ...sample().data.fee, expectedBaseUnits: '401000' } },
    { source: asset(request.destinationChain, request.from) },
    { destination: { ...sample().data.destination, decimals: 18 } },
    { destination: { ...sample().data.destination, isNative: true } },
    { additionalSourceFee: { amount: '1', decimals: 6, symbol: 'USDC' } }
  ]) {
    const reply = sample()
    Object.assign(reply.data, patch)
    assert.throws(() => summarize(reply, fields, now))
  }
  for (const change of [{ state: 'partial' }, { freshness: 'stale' }, { servedAt: now - 90000 }]) {
    assert.throws(() => summarize({ ...sample(), ...change }, fields, now))
  }
})

async function local(t, agent) {
  const server = demoServer({ agent })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  return (payload, site = origin) => fetch(origin + '/estimate', {
    method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
}

test('local form rejects unrelated origins, hides private fields and limits repeated clicks', async t => {
  const calls = []
  const post = await local(t, async (...args) => { calls.push(args); return sample(Date.now()) })
  assert.equal((await post(fields, 'https://example.org')).status, 403)
  assert.equal((await post({ ...fields, recipient: 'unexpected' })).status, 400)
  const response = await post(fields)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.doesNotMatch(await response.text(), /private-test-value|quoteId|workspace/)
  assert.equal((await post(fields)).status, 429)
  assert.deepEqual(calls, [['bridgeQuote', request]])
})

test('a different fee recipient leaves the invoice blank without retrying', async t => {
  let count = 0
  const post = await local(t, async () => {
    count++
    const reply = sample(Date.now())
    reply.data.fee.recipient = '0x' + '2'.repeat(40)
    return reply
  })
  const response = await post(fields)
  assert.equal(response.status, 502)
  assert.deepEqual(Object.keys(await response.json()), ['error'])
  assert.equal(count, 1)
})

for (const [status, code] of [[422,'ROUTE_UNAVAILABLE'], [429,'RATE_LIMITED'], [502,'NETWORK_ERROR']]) {
  test('no amount or retry after ' + code, async t => {
    let count = 0
    const post = await local(t, async () => { count++; throw { code, status, retryAfterSeconds: 30 } })
    const response = await post(fields)
    assert.equal(response.status, status)
    assert.deepEqual(Object.keys(await response.json()), ['error'])
    assert.equal(count, 1)
  })
}
