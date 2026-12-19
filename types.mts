import { BitpontClient, type ReadResult } from '@bitpont/sdk'

const client = new BitpontClient({ publicAccess: true })
const markets: Promise<ReadResult> = client.read('gmx.markets', {})
void markets
void client.batchAll([{ id: 'aave', resource: 'aave.account', params: {
  network: 'base', wallet: '0x' + '1'.repeat(40), credit: false
} }])
// @ts-expect-error Unknown resource names are not part of this contract.
client.read('gmx.typo', {})
// @ts-expect-error The client bounds retries to 0, 1 or 2.
new BitpontClient({ retries: 5 })
const hosted: 'https://www.bitpont.com/api/v1' = client.baseUrl
new BitpontClient({ baseUrl: hosted })
new BitpontClient({ baseUrl: 'https://www.bitpont.com/api/v1/', fetchImpl: async () => Response.json({}) })
// @ts-expect-error The API endpoint is read-only.
client.baseUrl = hosted
// @ts-expect-error Alternate API origins are unsupported.
new BitpontClient({ baseUrl: 'https://example.invalid/api/v1' })
