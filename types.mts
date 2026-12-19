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
