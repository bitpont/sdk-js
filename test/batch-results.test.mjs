import test from 'node:test'
import assert from 'node:assert/strict'
import { BitpontClient } from '@bitpont/sdk'

const read = { id: 'one', resource: 'gmx.markets', params: {} }
const ok = { id: read.id, resource: read.resource, status: 200, state: 'available', data: {} }

function fixture(...pages) {
  let calls = 0
  const client = new BitpontClient({ publicAccess: true, retries: 0, fetchImpl: async (url, opts) => {
    assert.equal(url, 'https://www.bitpont.com/api/v1/read/batch')
    assert.equal(opts.redirect, 'error')
    return Response.json({ requestId: 'page-' + ++calls, complete: true, ...pages.shift() })
  } })
  return { client, calls: () => calls }
}

for (const method of ['batch', 'batchAll']) {
  test(method + ' rejects missing or mismatched results and missing success data', async () => {
    for (const results of [
      [], [{ ...ok, id: 'another' }], [{ ...ok, resource: 'pendle.markets' }],
      [{ ...ok, data: undefined }], [{ ...ok, data: null }]
    ]) {
      const { client, calls } = fixture({ results })
      await assert.rejects(client[method]([read]), { code: 'INVALID_RESPONSE', requestId: 'page-1' })
      assert.equal(calls(), 1)
    }
  })

  test(method + ' preserves failed items and never promotes incomplete results', async () => {
    const failed = { id: read.id, resource: read.resource, status: 503,
      code: 'SERVICE_UNAVAILABLE', error: 'Offline', retryable: true }
    for (const page of [
      { results: [failed] }, { results: [{ ...ok, state: 'partial' }] },
      { results: [{ ...ok, state: 'stale' }] }, { results: [ok], complete: false }
    ]) {
      const { client, calls } = fixture(page)
      const result = await client[method]([read])
      assert.equal(result.complete, false)
      assert.deepEqual(result.results, page.results)
      assert.equal(calls(), 1)
    }
  })
}

test('a malformed second batch retains only validated first-page progress', async () => {
  const reads = Array.from({ length: 7 }, (_, i) => ({ ...read, id: 'row-' + i }))
  const first = reads.slice(0, 6).map(({ id }) => ({ ...ok, id }))
  const { client, calls } = fixture({ results: first }, { results: [{ ...ok, id: 'row-6', data: null }] })
  await assert.rejects(client.batchAll(reads), error => {
    assert.equal(error.code, 'INVALID_RESPONSE')
    assert.equal(error.requestId, 'page-2')
    assert.deepEqual(error.progress, {
      requestIds: ['page-1'], results: first, nextOffset: 6, remainingRequests: reads.slice(6)
    })
    return true
  })
  assert.equal(calls(), 2)
})

test('batch accepts six reads and rejects seven before transport', async () => {
  const reads = Array.from({ length: 7 }, (_, i) => ({ ...read, id: 'item-' + i }))
  const six = reads.slice(0, 6)
  const { client, calls } = fixture({ results: six.map(({ id }) => ({ ...ok, id })) })
  assert.equal((await client.batch(six)).complete, true)
  await assert.rejects(client.batch(reads), /1 to 6/)
  assert.equal(calls(), 1)
})

test('batchAll still partitions 120 reads into 20 ordered requests', async () => {
  const reads = Array.from({ length: 120 }, (_, i) => ({ ...read, id: 'item-' + i }))
  const results = reads.map(({ id }) => ({ ...ok, id }))
  const { client, calls } = fixture(...Array.from({ length: 20 }, (_, i) => ({
    results: results.slice(6 * i, 6 * (i + 1))
  })))
  const page = await client.batchAll(reads)
  assert.equal(page.complete, true)
  assert.deepEqual(page.results, results)
  assert.equal(calls(), 20)
})

test('batch rejects malformed envelopes and invalid success or error items', async () => {
  const failure = { id: read.id, resource: read.resource, status: 503,
    code: 'UNAVAILABLE', error: 'Offline', retryable: false }
  for (const page of [
    { results: [ok], requestId: undefined }, { results: [ok], requestId: 123 },
    { results: [ok], complete: undefined }, { results: [ok], complete: 'false' },
    ...[
      { ...ok, status: 204 }, { ...ok, status: '200' }, { ...ok, state: undefined },
      { ...ok, state: 'unknown' }, { ...ok, data: false }, { ...ok, data: [] },
      { ...failure, status: 503.5 }, { ...failure, error: undefined },
      { ...failure, code: 123 }, { ...failure, retryable: 'false' }
    ].map(item => ({ results: [item] }))
  ]) {
    const { client, calls } = fixture(page)
    await assert.rejects(client.batch([read]), { code: 'INVALID_RESPONSE' })
    assert.equal(calls(), 1)
  }
})

test('a valid mixed batch retains an item error even when it cannot be retried', async () => {
  const results = [ok, { id: 'two', resource: read.resource, status: 400,
    code: 'INVALID_PARAMETERS', error: 'Bad parameter', retryable: false }]
  const { client, calls } = fixture({ results, complete: false })
  const page = await client.batch([read, { ...read, id: 'two' }])
  assert.equal(page.complete, false)
  assert.deepEqual(page.results, results)
  assert.equal(calls(), 1)
})

test('sparse input fails before sending even the first complete chunk', async () => {
  const reads = Array.from({ length: 6 }, (_, i) => ({ ...read, id: 'item-' + i }))
  const first = { results: reads.map(({ id }) => ({ ...ok, id })) }
  reads.length = 7
  for (const run of [
    client => client.batch([read, , { ...read, id: 'last' }]),
    client => client.batches(reads).next(),
    client => client.batchAll(reads)
  ]) {
    const { client, calls } = fixture(first)
    await assert.rejects(run(client), /Each read needs a unique ID/)
    assert.equal(calls(), 0)
  }
})
