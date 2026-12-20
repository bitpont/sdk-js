import { usdc, formatUnits } from './amounts.mjs'

const source = { chain: 'evm:42161', token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }
// Direct deBridge source fees on supported EVM networks. See https://www.bitpont.com/fees/
const feeRecipient = '0x780f073c511c72fd49ead763f75e89a68b3075d9'
const destinations = {
  base: { chain: 'evm:8453', token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },
  ethereum: { chain: 'evm:1', token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }
}

export function input(fields) {
  if (!fields || typeof fields.destination !== 'string' ||
      !Object.hasOwn(destinations, fields.destination) || Object.keys(fields).length !== 2) {
    throw Error('Choose a supported destination and amount.')
  }
  const to = destinations[fields.destination]
  return { sourceChain: source.chain, from: source.token, destinationChain: to.chain,
    to: to.token, amount: usdc(fields.send).toString(), slippageBps: 50 }
}

function requireValid(value) {
  if (!value) throw Error('No matching, unexpired direct quote.')
}

function integer(value) {
  requireValid(typeof value === 'string' && /^(?:0|[1-9]\d{0,77})$/.test(value))
  return BigInt(value)
}

function matches(asset, identity) {
  return asset?.chainId === identity.chain && asset.address?.toLowerCase() === identity.token &&
    asset.symbol === 'USDC' && asset.isNative === false && asset.decimals === 6
}

const unavailable = new Set(['partial', 'stale', 'degraded', 'expired', 'unavailable', 'pending', 'error'])

function usable(value) {
  return !value.stale && !value.expired && !value.partial && !value.isPartial &&
    !value.degraded && value.available !== false && value.error == null &&
    !unavailable.has(value.state) && !unavailable.has(value.status) && !unavailable.has(value.freshness)
}

// Return only fields used to render a comparison. Never forward a workspace or quote ID.
export function summarize(result, fields, now = Date.now()) {
  const request = input(fields)
  const { destination } = fields
  const path = '/bridge/arbitrum/usdc/' + destination + '/usdc/'
  const quote = result?.data
  requireValid(result?.resource === 'agent.bridgeQuote' && result.state === 'available' &&
    ['unknown', 'observed', 'fresh'].includes(result.freshness) && quote?.provider === 'debridge' &&
    quote.executable === false && quote.submitted === false &&
    (quote.warning === null || quote.warning === '') &&
    usable(result) && usable(quote) && quote.amount === request.amount &&
    quote.reviewUrl === path && matches(quote.source, source) &&
    matches(quote.destination, destinations[destination]))
  const { expiresAt: quoteExpiry, fee, additionalSourceFee: extra } = quote
  const { expiresAt: responseExpiry = quoteExpiry } = result
  requireValid(Number.isSafeInteger(quoteExpiry) && quoteExpiry <= now + 300000 &&
    Number.isSafeInteger(responseExpiry))
  const expiresAt = Math.min(quoteExpiry, responseExpiry)
  requireValid(expiresAt > now && Number.isSafeInteger(result.servedAt) && result.servedAt < expiresAt &&
    result.servedAt >= now - 60000 && result.servedAt <= now + 5000)
  const output = integer(quote.outAmount)
  const minimum = integer(quote.minOut)
  requireValid(minimum > 0n && minimum <= output && fee?.basis === 'source-input' &&
    fee.bps === 40 && fee.state === 'quoted' && fee.settlementVerified === false &&
    fee.sourceAsset?.toLowerCase() === source.token && fee.chainId === source.chain &&
    fee.referralCode === 33127 && fee.recipient?.toLowerCase() === feeRecipient &&
    fee.expectedBaseUnits !== '0' &&
    integer(fee.expectedBaseUnits) === BigInt(request.amount) * 40n / 10000n)
  if (extra !== null) requireValid(extra?.symbol === 'ETH' && extra.decimals === 18)
  return {
    minimum: minimum.toString(), estimate: formatUnits(output),
    fee: formatUnits(integer(fee.expectedBaseUnits)),
    sourceFee: extra === null ? null : formatUnits(integer(extra.amount), 18),
    expiresAt, freshness: result.freshness, url: 'https://www.bitpont.com' + path
  }
}
