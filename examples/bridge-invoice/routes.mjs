// Only reviewed six-decimal native USDC destinations belong in this list.
// The same catalogue drives the local form, server validation and hosted links.
const destinations = new Map([
  ['base', ['evm:8453', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913']],
  ['ethereum', ['evm:1', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48']],
  ['polygon', ['evm:137', '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359']],
  ['avalanche', ['evm:43114', '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e']],
  ['solana', ['solana:mainnet', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']]
].map(([name, [chain, token]]) => {
  const path = '/bridge/arbitrum/usdc/' + name + '/usdc/'
  return [name, Object.freeze({ chain, token, path, url: 'https://www.bitpont.com' + path })]
}))

export function destinationFor(name) {
  return destinations.get(name)
}
