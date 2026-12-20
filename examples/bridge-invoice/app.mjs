import { usdc, compareMinimum, formatUnits } from './amounts.mjs'

const byId = id => document.getElementById(id)
const show = (id, value) => { byId(id).textContent = value }
// A public market is independent of the estimate. Never take the link from a response.
const routes = new Map([
  ['base', 'https://www.bitpont.com/bridge/arbitrum/usdc/base/usdc/'],
  ['ethereum', 'https://www.bitpont.com/bridge/arbitrum/usdc/ethereum/usdc/']
])
let quote, timer

function updateRoute() {
  const url = routes.get(byId('destination').value)
  const link = byId('open')
  link.hidden = !url
  if (url) link.href = url + '#bridgeTicket'
  else link.removeAttribute('href')
}

function clear(message, badge = 'Preview') {
  clearInterval(timer)
  quote = undefined
  updateRoute()
  for (const id of ['estimate', 'fee', 'extra', 'freshness', 'expiry', 'minimum']) show(id, '—')
  byId('status').classList.remove('shortfall')
  show('status', message)
  show('badge', badge)
}

function tick() {
  if (!quote) return
  const remaining = Math.ceil((quote.expiresAt - Date.now()) / 1000)
  if (remaining <= 0) return clear('Request a new estimate to compare again.', 'Expired')
  show('expiry', remaining + ' s')
}

function compare() {
  tick()
  if (!quote) return
  try {
    const due = byId('due').value
    byId('status').classList.toggle('shortfall', BigInt(quote.minimum) < usdc(due))
    show('status', compareMinimum(quote.minimum, due))
  } catch (error) {
    byId('status').classList.remove('shortfall')
    show('status', error.message)
  }
}

updateRoute()
for (const id of ['destination', 'send']) {
  byId(id).addEventListener('input', () => clear('Request a new estimate for these details.'))
}
byId('due').addEventListener('input', compare)
document.addEventListener('visibilitychange', tick)
byId('open').addEventListener('click', tick)

byId('form').addEventListener('submit', async event => {
  event.preventDefault()
  const send = byId('send').value
  const destination = byId('destination').value
  const fields = ['destination', 'send', 'submit'].map(byId)
  if (byId('submit').disabled) return
  clear('Checking the direct route…', 'Waiting')
  try {
    if (!routes.has(destination)) throw Error('Choose Base or Ethereum.')
    usdc(send)
    usdc(byId('due').value)
    fields.forEach(node => { node.disabled = true })
    const response = await fetch('/estimate', {
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ send, destination }), signal: AbortSignal.timeout(25000)
    })
    if (response.status !== 200) {
      const error = response.status >= 400 ? (await response.json().catch(() => null))?.error : null
      return clear(error || 'No complete estimate. Request a new quote.', 'Unavailable')
    }
    const data = await response.json()
    if (send !== byId('send').value || destination !== byId('destination').value) {
      return clear('Request a new estimate for these details.')
    }
    if (data.url !== routes.get(destination) ||
        !Number.isSafeInteger(data.expiresAt)) throw Error('Check the local response.')
    quote = data
    show('minimum', formatUnits(BigInt(data.minimum)) + ' USDC')
    show('badge', 'deBridge')
    show('estimate', data.estimate + ' USDC')
    show('fee', data.fee + ' USDC')
    show('extra', data.sourceFee == null ? 'None quoted' : data.sourceFee + ' ETH')
    show('freshness', data.freshness)
    timer = setInterval(tick, 500)
    compare()
  } catch (error) {
    clear(error instanceof TypeError || error.name === 'TimeoutError'
      ? 'No response. Check the local server and try again.' : error.message, 'Check input')
  } finally {
    fields.forEach(node => { node.disabled = false })
  }
})
