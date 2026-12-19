import { usdc, compareMinimum, formatUnits } from './amounts.mjs'

const byId = id => document.getElementById(id)
const show = (id, value) => { byId(id).textContent = value }
let quote, timer

function clear(message, badge = 'Preview') {
  clearInterval(timer)
  quote = undefined
  byId('open').hidden = true
  byId('open').removeAttribute('href')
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
    show('status', error.message)
  }
}

for (const id of ['destination', 'send']) {
  byId(id).addEventListener('input', () => clear('Request a new estimate for these details.'))
}
byId('due').addEventListener('input', compare)
document.addEventListener('visibilitychange', tick)
byId('open').addEventListener('click', event => {
  tick()
  if (!quote) event.preventDefault()
})

byId('form').addEventListener('submit', async event => {
  event.preventDefault()
  const send = byId('send').value
  const destination = byId('destination').value
  const fields = ['destination', 'send', 'submit'].map(byId)
  if (byId('submit').disabled) return
  clear('Checking the direct route…', 'Waiting')
  try {
    usdc(send)
    usdc(byId('due').value)
    fields.forEach(node => { node.disabled = true })
    const response = await fetch('/estimate', {
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ send, destination }), signal: AbortSignal.timeout(25000)
    })
    const data = await response.json()
    if (!response.ok) return clear(data.error, 'Unavailable')
    if (data.url !== 'https://www.bitpont.com/bridge/arbitrum/usdc/' + destination + '/usdc/' ||
        !Number.isSafeInteger(data.expiresAt)) throw Error('Check the local response.')
    quote = data
    show('minimum', formatUnits(BigInt(data.minimum)) + ' USDC')
    show('badge', 'deBridge')
    show('estimate', data.estimate + ' USDC')
    show('fee', data.fee + ' USDC')
    show('extra', data.sourceFee == null ? 'None quoted' : data.sourceFee + ' ETH')
    show('freshness', data.freshness)
    byId('open').href = data.url
    byId('open').hidden = false
    timer = setInterval(tick, 500)
    compare()
  } catch (error) {
    clear(error instanceof TypeError || error.name === 'TimeoutError'
      ? 'No response. Check the local server and try again.' : error.message, 'Check input')
  } finally {
    fields.forEach(node => { node.disabled = false })
  }
})
