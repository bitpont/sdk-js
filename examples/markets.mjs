import { BitpontClient } from '@bitpont/sdk'
import { pathToFileURL } from 'node:url'

export async function listMarkets(client) {
  const snapshot = await client.read('gmx.markets', {})
  const { state, data, observedAt } = snapshot
  if (state !== 'available' || !Number.isSafeInteger(observedAt) ||
      !data?.network || !Array.isArray(data.markets)) {
    throw new Error('No usable observation. State: ' + state)
  }
  return data.markets.filter(m => m.available === true).map(m => {
    if (!m.address || !m.symbol) throw new Error('Missing market identity')
    return { network: data.network, symbol: m.symbol, address: m.address,
      observed: new Date(observedAt).toISOString() }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new BitpontClient({ publicAccess: true, retries: 0 })
  try {
    console.table(await listMarkets(client))
  } catch (error) {
    console.error(error.code ?? 'NO_DATA', error.message)
    process.exitCode = 1
  }
}
