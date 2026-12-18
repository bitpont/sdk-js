import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BitpontClient, BitpontApiError } from '@bitpont/sdk'
import { listMarkets } from '../examples/markets.mjs'

const market = { symbol: 'ETH/USD', available: true, address: 'market-1' }
const snapshot = { state: 'available', observedAt: 1700000000000,
  data: { network: 'arbitrum', markets: [market, { ...market, available: false }] } }
function stub(...queue) {
  const requests = []
  const client = new BitpontClient({ publicAccess: true, fetchImpl: async (url, opts) => {
    requests.push({url, ...opts})
    const result = queue.shift()
    if (result instanceof Error) throw result
    return result
  } })
  return { client, requests }
}
const busy = (seconds = '0') => Response.json({ retryable: true, code: 'RATE_LIMITED' },
  { status: 429, headers: { 'Retry-After': seconds } })

test('keyless example uses one GET and filters unavailable markets', async () => {
  const {client, requests} = stub(Response.json(snapshot))
  assert.deepEqual(await listMarkets(client), [{ network: 'arbitrum',
    symbol: 'ETH/USD', address: 'market-1', observed: '2023-11-14T22:13:20.000Z' }])
  assert.equal(requests.length, 1)
  assert.equal(new URL(requests[0].url).pathname, '/api/v1/read/gmx.markets')
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].redirect, 'error')
  assert.equal(new Headers(requests[0].headers).has('Authorization'), false)
})
test('unusable snapshots are never displayed as live rows', async () => {
  for (const patch of [{state:'partial'}, {state:'stale'}, {observedAt:null}, {data:{}}]) {
    const {client} = stub(Response.json({...snapshot, ...patch}))
    await assert.rejects(listMarkets(client), /No usable observation/)
  }
})
test('public workspace stays out of JSON and keys require explicit server use', () => {
  const {client} = stub()
  assert.equal(JSON.stringify(client).includes(client.workspace), false)
  assert.throws(() => new BitpontClient({apiKey:'x'.repeat(32),publicAccess:true}))
  assert.throws(() => new BitpontClient({baseUrl:'http://example.org/api/v1'}))
})
test('unknown paths, actions and invalid query values stop locally', () => {
  const {client,requests} = stub()
  assert.throws(() => client.read('../gmx', {}))
  assert.throws(() => client.agent('missing', {}))
  assert.throws(() => client.read('gmx.markets', {limit:1}))
  assert.equal(requests.length, 0)
})
test('eligible read retries once on a retryable 429', async () => {
  const {client, requests} = stub(busy(), Response.json(snapshot))
  assert.deepEqual(await client.read('gmx.markets', {}), snapshot)
  assert.equal(requests.length, 2)
})
test('defer long rate-limit waits to the caller', async () => {
  const {client,requests} = stub(busy('60'))
  await assert.rejects(client.resources(), error => error instanceof BitpontApiError &&
    error.status === 429 && error.retryAfterSeconds === 60)
  assert.equal(requests.length, 1)
})
test('invalid JSON and transport interruption never trigger replay', async () => {
  for (const failure of [new Response('<html>'), new Error('network offline')]) {
    const {client,requests} = stub(failure)
    await assert.rejects(client.resources(), BitpontApiError)
    assert.equal(requests.length, 1)
  }
})
test('a submission is never retried, even when a mock says retryable', async () => {
  const {client,requests} = stub(busy())
  await assert.rejects(client.agent('tronSignedSubmit', {}), {status:429})
  assert.equal(requests.length, 1)
  assert.equal(requests[0].method, 'POST')
})
test('pre-cancelled read never touches transport', async () => {
  const {client,requests} = stub()
  await assert.rejects(client.resources({signal:AbortSignal.abort()}), {code:'CANCELLED'})
  assert.equal(requests.length, 0)
})
