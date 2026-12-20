import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BitpontClient, BitpontApiError } from '@bitpont/sdk'
import { listMarkets } from '../examples/markets.mjs'

const market = { symbol: 'ETH/USD', available: true, address: 'market-1' }
const snapshot = { requestId: 'snapshot', resource: 'gmx.markets', state: 'available', servedAt: 1700000000001,
  freshness: 'observed', observedAt: 1700000000000,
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
test('GMX rows require a non-stale observation', async () => {
  for (const patch of [{freshness:'stale'}, {observedAt:0}]) {
    const {client,requests} = stub(Response.json({...snapshot, ...patch}))
    await assert.rejects(listMarkets(client), /No usable observation/)
    assert.equal(requests.length, 1)
  }
})
test('single reads reject incorrect resources and malformed results without replay', async () => {
  for (const body of [null, [], {}, ...[
    {resource:'pendle.markets'}, {resource:undefined}, {data:null}, {data:[]}, {data:'invalid'},
    {state:'ready'}, {state:undefined}, {servedAt:'0'}, {servedAt:undefined},
    {observedAt:'0'}, {freshness:'fresh'}, {requestId:' '}, {requestId:undefined}
  ].map(patch => ({...snapshot, ...patch}))]) {
    const {client,requests} = stub(Response.json(body, {headers:{'X-Request-ID':'header-id'}}))
    await assert.rejects(client.read('gmx.markets'), {
      name:'BitpontApiError', code:'INVALID_RESPONSE', status:200, retryable:false,
      requestId:body?.requestId === 'snapshot' ? 'snapshot' : 'header-id'
    })
    assert.equal(requests.length, 1)
  }
})
test('limited coverage, stale data and optional freshness fields remain visible to callers', async () => {
  const base = {requestId:'test', resource:'gmx.markets', servedAt:1700000000001, data:{}}
  for (const body of [
    {...base, state:'available'},
    {...base, state:'partial', freshness:'unknown', observedAt:null},
    {...base, state:'stale', freshness:'stale', observedAt:1700000000000}
  ]) {
    const {client} = stub(Response.json(body))
    assert.deepEqual(await client.read('gmx.markets'), body)
  }
})
test('a mismatched second page is rejected before it reaches the caller', async () => {
  const first = {requestId:'test', resource:'hyperliquid.directory', state:'available', servedAt:1700000000001,
    pagination:{requestParameter:'page', next:2}, data:{items:[]}}
  const {client,requests} = stub(Response.json(first), Response.json(snapshot))
  const pages = client.pages(first.resource)
  assert.deepEqual((await pages.next()).value, first)
  await assert.rejects(pages.next(), {code:'INVALID_RESPONSE'})
  assert.equal(requests.length, 2)
})
test('HTTP errors preserve API error details for single reads', async () => {
  const error = {requestId:'denied', code:'ACCESS_DENIED', error:'Denied'}
  const {client,requests} = stub(Response.json(error, {status:403}))
  await assert.rejects(client.read('gmx.markets'), {status:403, code:error.code, requestId:error.requestId})
  assert.equal(requests.length, 1)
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
test('unsolicited partial HTTP content cannot appear as an available read', async () => {
  const {client, requests} = stub(Response.json(snapshot, {
    status: 206, headers: { 'X-Request-ID': 'range-test' }
  }))
  await assert.rejects(client.read('gmx.markets', {}), {
    code: 'INVALID_RESPONSE', status: 206, requestId: 'range-test'
  })
  assert.equal(requests.length, 1)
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

test('batchAll preserves both values of the Aave credit flag', async () => {
  const resource = 'aave.account'
  const reads = [true, false].map((credit, i) => ({
    id: 'aave-' + i, resource, params: {network:'base', wallet:'0x' + '1'.repeat(40), credit}
  }))
  const results = reads.map(({id}) => ({id, resource, status:200, state:'available', data:{}}))
  const {client, requests} = stub(Response.json({requestId:'fixture', complete:true, results}))
  assert.equal((await client.batchAll(reads)).complete, true)
  assert.equal(requests.length, 1)
  assert.deepEqual(JSON.parse(requests[0].body), {requests:reads})
})

test('batches reject invalid identities and other boolean fields before transport', async () => {
  const {client, requests} = stub()
  const valid = {id:'markets', resource:'gmx.markets', params:{}}
  for (const patch of [
    {id:undefined}, {id:1}, {resource:undefined}, {resource:null},
    {params:{credit:true}}, {resource:'aave.account', params:{wallet:false}}
  ]) {
    const reads = [{...valid, ...patch}]
    await assert.rejects(client.batchAll(reads), /unique ID|Invalid resource|Read parameters/)
    await assert.rejects(client.batch(reads), /unique ID|Invalid resource|Read parameters/)
  }
  await assert.rejects(client.batchAll([valid, valid]), /unique ID/)
  assert.equal(requests.length, 0)
})

const continuation = (resource, requestParameter, next) => Response.json({
  requestId:'test', resource, state:'available', servedAt:1700000000001, pagination:{requestParameter, next}, data:{}
})

test('pagination stops before re-reading an initial page or cursor', async () => {
  for (const [resource, params, field, second, first] of [
    ['hyperliquid.directory', {page:'1'}, 'page', 2, '1'],
    ['hyperliquid.directory', {}, 'page', '2', 1],
    ['pendle.markets', {network:'ethereum', cursor:'start'}, 'cursor', 'other', 'start']
  ]) {
    const {client, requests} = stub(continuation(resource, field, second), continuation(resource, field, first))
    const pages = client.pages(resource, params)
    assert.equal((await pages.next()).done, false)
    assert.equal((await pages.next()).done, false)
    await assert.rejects(pages.next(), {code:'PAGINATION_STALLED'})
    assert.equal(requests.length, 2)
  }
})

test('pagination follows an opaque cursor once and stops at null', async () => {
  const cursor = 'a+b=/'
  const {client, requests} = stub(continuation('pendle.markets', 'cursor', cursor), continuation('pendle.markets', 'cursor', null))
  const pages = client.pages('pendle.markets', {network:'ethereum'})
  assert.equal((await pages.next()).done, false)
  assert.equal((await pages.next()).done, false)
  assert.equal((await pages.next()).done, true)
  assert.equal(requests.length, 2)
  const query = new URL(requests[1].url).searchParams
  assert.equal(query.get('cursor'), cursor)
  assert.equal(query.get('network'), 'ethereum')
})

const hosted = 'https://www.bitpont.com/api/v1'

test('only the canonical API endpoint is accepted and configuration is immutable', () => {
  const mock = async () => assert.fail('Unexpected request')
  for (const baseUrl of [undefined, hosted, hosted + '/']) {
    const client = new BitpontClient({baseUrl, fetchImpl: mock})
    assert.equal(client.baseUrl, hosted)
    assert.throws(() => { client.baseUrl = 'https://example.invalid/api/v1' }, TypeError)
    assert.throws(() => Object.defineProperty(client, 'baseUrl', {value:'other'}), TypeError)
    assert.throws(() => { client.fetchImpl = fetch }, TypeError)
  }
  for (const baseUrl of ['https://example.invalid/api/v1', 'http://127.0.0.1/api/v1',
    'http://localhost:8788/api/v1', hosted + '?custom=1', hosted + '#test',
    'https://user@www.bitpont.com/api/v1', 'https://www.bitpont.com:8443/api/v1',
    'https://www.bitpont.com/other/api/v1', null]) {
    assert.throws(() => new BitpontClient({baseUrl,fetchImpl:mock}), /Bitpont API/)
  }
  assert.throws(() => new BitpontClient({fetchImpl:null}), TypeError)
})

test('keyed and workspace requests keep the official URL and reject redirects', async () => {
  const apiKey = 'a'.repeat(32)
  const workspace = 'b'.repeat(64)
  for (const options of [{apiKey}, {workspace}]) {
    const seen = []
    const client = new BitpontClient({...options, fetchImpl: async (url, init) => {
      seen.push({url, init})
      return Response.json({requestId:'synthetic'})
    }})
    await client.resources()
    await client.quoteSwap({})
    await client.agent('bridgeQuote', {})
    assert.deepEqual(seen.map(r => r.url), [
      hosted + '/resources', hosted + '/quotes/evm-swap', hosted + '/agent/bridge/quote'
    ])
    for (const {init} of seen) {
      assert.equal(init.redirect, 'error')
      const headers = new Headers(init.headers)
      assert.equal(headers.get('Authorization'), options.apiKey ? 'Bearer ' + apiKey : null)
      assert.equal(headers.get('X-Bitpont-Workspace'), options.workspace ?? null)
    }
  }
})

test('redirect responses cannot produce a result or a retry', async () => {
  for (const response of [
    Response.redirect('https://example.invalid/', 307),
    Object.defineProperty(Response.json({}), 'redirected', {value:true}),
    Object.defineProperty(Response.json({}), 'url', {value:'https://example.invalid/api/v1/resources'})
  ]) {
    const {client,requests} = stub(response)
    await assert.rejects(client.resources(), {code:'UNEXPECTED_REDIRECT'})
    assert.equal(requests.length, 1)
  }
})

test('path normalization cannot change the approved route or move the request to another host', async () => {
  const {client,requests} = stub(continuation('pendle.markets', 'cursor', null))
  for (const path of ['//example.invalid/api/v1', '/read/..', '/read/.', '/read/%2E%2E',
    '/resources#other', '/resources\\other', 'https://example.invalid/api/v1']) {
    await assert.rejects(client.request(path), /Unsupported Bitpont API request/)
  }
  assert.equal(requests.length, 0)
  const cursor = 'a+b=/&target=https://example.invalid/#fragment'
  await client.read('pendle.markets', {network:'ethereum',cursor})
  const url = new URL(requests[0].url)
  assert.equal(url.origin + url.pathname, hosted + '/read/pendle.markets')
  assert.equal(url.searchParams.get('cursor'), cursor)
  assert.equal(requests.length, 1)
})
