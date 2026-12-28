import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BitpontClient } from '@bitpont/sdk'

function fixture(resource, params, pagination, data = {}) {
  const calls = []
  const client = new BitpontClient({ fetchImpl: async url => {
    calls.push(new URL(url).searchParams)
    return Response.json({ requestId:'page-' + calls.length, resource, state:'available', servedAt:1700000000001,
      data, pagination:calls.length === 1 ? pagination : null })
  } })
  return { calls, pages:client.pages(resource, params), client }
}

async function blocked(resource, params, pagination, data) {
  const { calls, pages } = fixture(resource, params, pagination, data)
  assert.equal((await pages.next()).value.requestId, 'page-1')
  await assert.rejects(pages.next(), { code:'PAGINATION_STALLED', requestId:'page-1' })
  assert.equal(calls.length, 1)
}

test('reject unseen backward pages, invalid numbers and out-of-range continuations', async () => {
  for (const [resource, page, next] of [
    ['hyperliquid.directory','8',6], ['site.search','5','3'], ['options.contracts','1',10001],
    ['evm-wallet.balances','999','1001'], ['evm-limit.orders','99',101]
  ]) await blocked(resource, {page}, {requestParameter:'page', next})
  for (const next of [0, -2, 1.5, '2e1', '02', ' 2', '2\n', '٢', '+2', ''])
    await blocked('earn.opportunities', {}, {requestParameter:'page', next})
})

test('skip offsets move forward without converting 78-digit strings to numbers', async () => {
  for (const next of [99, '00101', '1'.repeat(79), Number.MAX_SAFE_INTEGER + 1])
    await blocked('morpho.positions', {skip:'100'}, {requestParameter:'skip', next})
  const skip = '9'.repeat(77) + '8'
  const next = '9'.repeat(78)
  const { pages, calls } = fixture('morpho.positions', {skip}, {requestParameter:'skip', next})
  for await (const page of pages) assert.equal(page.state, 'available')
  assert.equal(calls[1].get('skip'), next)
})

test('only scalar continuations can become request parameters', async () => {
  for (const next of [false, true, {}, ['abc'], undefined, '', 'bad\u0000cursor', Number.MAX_SAFE_INTEGER + 1])
    await blocked('pendle.markets', {network:'base'}, {requestParameter:'cursor', next})
  await blocked('pendle.markets', {}, {requestParameter:['cursor'], next:'a'})
  await blocked('pendle.markets', {}, false)
})

test('a caller cannot change the continuation by editing a page between reads', async () => {
  const token = 'z+/= &0'
  const { pages, calls } = fixture('pendle.markets', {network:'base',cursor:'zz'},
    {requestParameter:'cursor', next:token})
  const first = (await pages.next()).value
  first.pagination.next = 'replaced'
  first.pagination.requestParameter = 'page'
  await pages.next()
  assert.deepEqual(Object.fromEntries(calls[1]), {network:'base', cursor:token})
  assert.equal((await pages.next()).done, true)
})

test('a later response cannot switch from page numbers to a cursor', async () => {
  let calls = 0
  const resource = 'site.search'
  const client = new BitpontClient({ fetchImpl: async () => Response.json({
    requestId:'read-' + ++calls, resource, state:'available', servedAt:1700000000001, data:{},
    pagination:calls === 1 ? {requestParameter:'page',next:2} : {requestParameter:'cursor',next:'new'}
  }) })
  const pages = client.pages(resource, {q:'ETH'})
  await pages.next()
  await pages.next()
  await assert.rejects(pages.next(), {code:'PAGINATION_STALLED', requestId:'read-2'})
  assert.equal(calls, 2)
})

test('preserve the history window and lending scan identity across yields', async () => {
  const history = fixture('hyperliquid.history', {startTime:'1'},
    {requestParameter:'startTime', next:2}, {startTime:1,endTime:3})
  const first = (await history.pages.next()).value
  first.data.endTime = 500
  await history.pages.next()
  assert.deepEqual(Object.fromEntries(history.calls[1]), {startTime:'2',endTime:'3'})

  const scanId = 'a'.repeat(64)
  const lending = fixture('jupiter-lending.portfolio', {},
    {requestParameter:'cursor', next:'2', continuation:{scanId}})
  const page = (await lending.pages.next()).value
  page.pagination.continuation.scanId = 'b'.repeat(64)
  await lending.pages.next()
  assert.equal(lending.calls[1].get('scanId'), scanId)
})

test('the highest permitted next page retains the original filters', async () => {
  for (const [resource, limit] of [['hyperliquid.directory',10000],['evm-wallet.balances',1000],['evm-limit.orders',100]]) {
    const {pages, calls} = fixture(resource, {page:String(limit-1),limit:'2'}, {requestParameter:'page',next:limit})
    for await (const page of pages) assert.equal(page.state, 'available')
    assert.deepEqual(Object.fromEntries(calls[1]), {page:String(limit),limit:'2'})
  }
})

test('readPlan reports a stalled continuation without fetching a second page', async () => {
  const resource = 'hyperliquid.directory'
  const {client, calls} = fixture(resource, {}, {requestParameter:'page',next:2})
  const plan = {mode:'read-plan', submitted:false, excluded:[], requests:[{id:'one',resource,params:{page:'4'}}]}
  const events = await Array.fromAsync(client.readPlan(plan))
  assert.deepEqual(events.map(event => event.type), ['page','error'])
  assert.equal(events[1].error.code, 'PAGINATION_STALLED')
  assert.equal(events[1].pagesRead, 1)
  assert.equal(calls.length, 1)
})
