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
