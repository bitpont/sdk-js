import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BitpontClient } from '@bitpont/sdk'

const hash = '0x' + 'Ab'.repeat(32)
const networks = [
  'ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'bnb', 'avalanche',
  'etherlink', 'megaeth', 'robinhood', 'hyperevm', 'monad', 'linea', 'sonic',
  'unichain', 'berachain', 'sei', 'plasma', 'cronos', 'arc'
]

function fixture(overrides = {}, freshness) {
  const calls = []
  const client = new BitpontClient({ fetchImpl: async (url, { method }) => {
    calls.push({ url, method })
    const network = new URL(url).searchParams.get('network')
    return Response.json({
      requestId: 'fixture', resource: 'transactions.status', state: 'available', freshness, servedAt: 1700000000001,
      data: { network, hash: hash.toLowerCase(), status: 'included', confirmations: 2, ...overrides }
    })
  } })
  return { calls, client }
}

test('watchTransaction supports every declared status network with a single hosted read', async () => {
  for (const network of networks) {
    const { client, calls } = fixture()
    const params = { network, hash }
    const watcher = client.watchTransaction(params, { maxPolls: 1 })
    params.network = 'changed-after-call'
    const results = await Array.fromAsync(watcher)
    assert.equal(results.length, 1)
    assert.equal(results[0].data.network, network)
    assert.deepEqual(calls, [{
      method: 'GET',
      url: 'https://www.bitpont.com/api/v1/read/transactions.status?network=' + network + '&hash=' + hash
    }])
  }
})

test('watchTransaction rejects invalid identities before a read', async () => {
  const { client, calls } = fixture()
  for (const patch of [{ network: 'unknown' }, { network: 'Linea' }, { hash: '0x01' }, { extra: '1' }]) {
    const watcher = client.watchTransaction({ network: 'linea', hash, ...patch })
    await assert.rejects(watcher.next(), /exact network and transaction hash/)
  }
  assert.equal(calls.length, 0)
})

test('a different response network or hash cannot establish inclusion', async () => {
  for (const patch of [{ network: 'base' }, { hash: '0x' + '00'.repeat(32) }]) {
    const { client, calls } = fixture(patch)
    const watcher = client.watchTransaction({ network: 'linea', hash }, { maxPolls: 1 })
    await assert.rejects(watcher.next(), { code: 'INVALID_RESPONSE', requestId: 'fixture' })
    assert.equal(calls.length, 1)
  }
})

test('a reverted transaction is terminal only after enough confirmations', async () => {
  for (const confirmations of [1, 2]) {
    const { client, calls } = fixture({ status: 'reverted', confirmations })
    const watcher = client.watchTransaction({ network: 'arc', hash }, { maxPolls: 1, confirmations: 2 })
    assert.equal((await watcher.next()).value.data.status, 'reverted')
    if (confirmations === 1) await assert.rejects(watcher.next(), { code: 'POLLING_LIMIT' })
    else assert.equal((await watcher.next()).done, true)
    assert.equal(calls.length, 1)
  }
})

for (const status of ['included', 'reverted']) {
  test('a stale ' + status + ' observation is yielded without ending the watch', async () => {
    const { client, calls } = fixture({ status }, 'stale')
    const watcher = client.watchTransaction({ network: 'base', hash }, { maxPolls: 1, confirmations: 2 })
    const { value } = await watcher.next()
    assert.equal(value.data.status, status)
    assert.equal(value.freshness, 'stale')
    await assert.rejects(watcher.next(), { code: 'POLLING_LIMIT', requestId: 'fixture' })
    assert.equal(calls.length, 1)
  })
}
