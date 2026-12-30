import { test } from 'node:test'
import assert from 'node:assert/strict'

const route = to => 'https://www.bitpont.com/bridge/arbitrum/usdc/' + to + '/usdc/'

// Exercise the browser event handlers without a network or a DOM dependency.
async function form(t) {
  const nodes = new Map()
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: true, classList: { remove() {}, toggle() {} },
      removeAttribute(name) { delete this[name] },
      addEventListener(name, fn) { this[name] = fn }
    })
    return nodes.get(id)
  }
  node('destination').value = 'base'
  node('send').value = '100'
  node('due').value = '99.50'
  globalThis.document = { getElementById: node, addEventListener() {} }
  t.after(() => { delete globalThis.document })
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1700000000000 })
  const request = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected request') })
  await import('../examples/bridge-invoice/app.mjs?' + encodeURIComponent(t.name))
  const submit = async (status, changes = {}) => {
    request.mock.mockImplementationOnce(async () => Response.json({
      url: route(node('destination').value), minimum: '99499999', fee: '0.40', sourceFee: '0.001',
      estimate: '99.60', freshness: 'unknown', expiresAt: Date.now() + 1200, ...changes
    }, { status }))
    await node('form').submit({ preventDefault() {} })
  }
  return { node, submit, request }
}

function empty(node, destination) {
  for (const id of ['estimate', 'minimum', 'fee', 'extra', 'freshness', 'expiry']) {
    assert.equal(node(id).textContent, '—', id)
  }
  assert.equal(node('open').hidden, false)
  assert.equal(node('open').href, route(destination) + '#bridgeTicket')
}

test('market follows the selected destination independently of the invoice', async t => {
  const { node, submit, request } = await form(t)
  assert.equal(node('open').href, route('base') + '#bridgeTicket')
  assert.equal(request.mock.callCount(), 0)
  await submit(200)
  assert.equal(node('fee').textContent, '0.40 USDC')
  assert.equal(node('extra').textContent, '0.001 ETH')
  node('due').value = '99'
  node('due').input()
  assert.match(node('status').textContent, /above target/)
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body), { send: '100', destination: 'base' })
  node('send').value = '125'
  node('send').input()
  empty(node, 'base')
  node('destination').value = 'ethereum'
  node('destination').input()
  empty(node, 'ethereum')
  assert.equal(request.mock.callCount(), 1)
  node('destination').value = 'constructor'
  node('destination').input()
  assert.equal(node('open').hidden, true)
  assert.equal(node('open').href, undefined)
})

test('expiry clears amounts even on a click between timer ticks and allows a fresh review', async t => {
  const { node, submit } = await form(t)
  await submit(200)
  t.mock.timers.tick(1200)
  node('open').click({ preventDefault() { assert.fail('Market navigation was blocked') } })
  assert.equal(node('badge').textContent, 'Expired')
  empty(node, 'base')
  await submit(200)
  t.mock.timers.tick(1600)
  empty(node, 'base')
})

test('changing between Polygon and Avalanche clears the quote and keeps only the selected hosted link', async t => {
  const { node, submit, request } = await form(t)
  node('destination').value = 'polygon'
  node('destination').input()
  empty(node, 'polygon')
  await submit(200)
  assert.equal(node('fee').textContent, '0.40 USDC')
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body), { send: '100', destination: 'polygon' })
  node('destination').value = 'avalanche'
  node('destination').input()
  empty(node, 'avalanche')
  await submit(200, { url: route('polygon') })
  empty(node, 'avalanche')
  await submit(200)
  assert.equal(node('fee').textContent, '0.40 USDC')
  assert.deepEqual(JSON.parse(request.mock.calls[2].arguments[1].body), { send: '100', destination: 'avalanche' })
  assert.equal(node('open').href, route('avalanche') + '#bridgeTicket')
})

test('Solana selection keeps invoice data local and rejects stale EVM results', async t => {
  const { node, submit, request } = await form(t)
  await submit(200)
  node('destination').value = 'solana'
  node('destination').input()
  empty(node, 'solana')
  await submit(200, { url: route('base') })
  empty(node, 'solana')
  await submit(200)
  assert.equal(node('fee').textContent, '0.40 USDC')
  assert.deepEqual(JSON.parse(request.mock.calls[2].arguments[1].body), { send: '100', destination: 'solana' })
  node('due').value = '101'
  node('due').input()
  assert.match(node('status').textContent, /below target/)
  assert.equal(request.mock.callCount(), 3)
})

test('partial, unavailable or mismatched responses cannot supply an estimate or change the link', async t => {
  const { node, submit } = await form(t)
  for (const status of [202, 206, 429, 502]) {
    await submit(status)
    assert.equal(node('badge').textContent, 'Unavailable')
    empty(node, 'base')
  }
  for (const url of [route('ethereum'), route('base') + '?invoice=1', 'https://example.org/']) {
    await submit(200, { url })
    empty(node, 'base')
  }
})
