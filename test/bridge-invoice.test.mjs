import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { usdc, compareMinimum, formatUnits } from '../examples/bridge-invoice/amounts.mjs'
import { input, summarize } from '../examples/bridge-invoice/quote.mjs'
import { demoServer } from '../examples/bridge-invoice/server.mjs'

const fields = { send: '100', destination: 'base' }
const request = input(fields)
const asset = (chainId, address) => ({ chainId, address, decimals: 6, isNative: false, symbol: 'USDC' })
const now = 1700000000000
function sample(t = now, selection = fields) {
  const request = input(selection)
  return {
    resource: 'agent.bridgeQuote', state: 'available', servedAt: t, freshness: 'unknown',
    data: {
      amount: '100000000', outAmount: '99600000', minOut: '99499999', provider: 'debridge',
      quoteId: 'private-test-value', source: asset(request.sourceChain, request.from),
      destination: asset(request.destinationChain, request.to), reviewUrl: '/bridge/arbitrum/usdc/' + selection.destination + '/usdc/',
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

const addedDestinations = [
  ['polygon', 'evm:137', '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359'],
  ['avalanche', 'evm:43114', '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'],
  ['solana', 'solana:mainnet', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']
]

for (const [destination, chainId, address] of addedDestinations) {
  test(destination + ' uses exact native USDC and the same fee and minimum checks', () => {
    const selection = { send: '100', destination }
    const req = input(selection)
    const path = '/bridge/arbitrum/usdc/' + destination + '/usdc/'
    assert.deepEqual(req, { ...request, destinationChain: chainId, to: address })
    const reply = sample(now, selection)
    const view = summarize(reply, selection, now)
    assert.equal(view.url, 'https://www.bitpont.com' + path)
    assert.equal(view.fee, '0.40')
    assert.equal(compareMinimum(view.minimum, '99.50'), '0.000001 USDC below target')
    for (const patch of [
      { destination: { ...reply.data.destination, address: request.to } },
      { destination: { ...reply.data.destination, chainId: 'evm:8453' } },
      { destination: { ...reply.data.destination, decimals: 18 } },
      { reviewUrl: '/bridge/arbitrum/usdc/base/usdc/' },
      { fee: { ...reply.data.fee, bps: 0 } }
    ]) {
      assert.throws(() => summarize({ ...reply, data: { ...reply.data, ...patch } }, selection, now), /No matching/)
    }
  })
}

test('Solana mint identity is case-sensitive and mainnet-specific', () => {
  const selection = { ...fields, destination: 'solana' }
  const reply = sample(now, selection)
  const destination = reply.data.destination
  assert.equal(summarize(reply, selection, now).fee, '0.40')
  for (const patch of [
    { address: destination.address.toLowerCase() },
    { address: destination.address.toUpperCase() },
    { address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
    { chainId: 'solana:devnet' }, { chainId: 'evm:42161' }, { isNative: true },
    { address: 123 }, { symbol: 'USDT' }
  ]) {
    assert.throws(() => summarize({ ...reply, data: { ...reply.data, destination: { ...destination, ...patch } } }, selection, now), /No matching/)
  }
  const base = sample()
  base.data.destination.address = base.data.destination.address.toUpperCase()
  assert.equal(summarize(base, fields, now).fee, '0.40')
})

test('all displayed destinations are allowed and unsupported identities are not offered', async () => {
  const markup = await readFile(new URL('../examples/bridge-invoice/index.html', import.meta.url), 'utf8')
  assert.deepEqual([...markup.matchAll(/<option value="([^"]+)">/g)].map(match => match[1]),
    ['base', 'ethereum', 'polygon', 'avalanche', 'solana'])
  for (const destination of ['bnb', 'optimism', 'linea', 'solana:devnet', 'constructor', 'polygon?invoice=1']) {
    assert.throws(() => input({ ...fields, destination }))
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

for (const [destination, chainId, address] of addedDestinations) {
  test('local ' + destination + ' estimate sends only the selected public route and amount', async t => {
    const selection = { send: '100', destination }
    const calls = []
    const post = await local(t, async (...args) => { calls.push(args); return sample(Date.now(), selection) })
    const response = await post(selection)
    assert.equal(response.status, 200)
    const view = await response.json()
    assert.equal(view.url, 'https://www.bitpont.com/bridge/arbitrum/usdc/' + destination + '/usdc/')
    assert.deepEqual(calls, [['bridgeQuote', { ...request, destinationChain: chainId, to: address }]])
  })
}

test('local server serves the shared route catalogue without requesting a quote', async t => {
  const server = demoServer({ agent() { assert.fail('Unexpected quote') } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const reply = await fetch('http://127.0.0.1:' + server.address().port + '/routes.mjs')
  assert.equal(reply.status, 200)
  assert.match(reply.headers.get('content-type'), /text\/javascript/)
  assert.match(await reply.text(), /export function destinationFor/)
})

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
