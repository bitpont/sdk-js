import { usdc, formatUnits } from './amounts.mjs'
import { destinationFor } from './routes.mjs'

const source = { chain: 'evm:42161', token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }
// Direct deBridge source fees on supported EVM networks. See https://www.bitpont.com/fees/
const feeRecipient = '0x780f073c511c72fd49ead763f75e89a68b3075d9'
export function input(fields) {
  const to = destinationFor(fields?.destination)
  if (!to || Object.keys(fields).length !== 2) {
    throw Error('Choose a supported destination and amount.')
  }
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
  if (asset?.chainId !== identity.chain || typeof asset.address !== 'string') return false
  // EVM contract addresses are case-insensitive; a Solana mint is not.
  const address = identity.chain.startsWith('evm:') ? asset.address.toLowerCase() : asset.address
  return address === identity.token && asset.symbol === 'USDC' &&
    asset.isNative === false && asset.decimals === 6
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
  const destination = destinationFor(fields.destination)
  const quote = result?.data
  requireValid(result?.resource === 'agent.bridgeQuote' && result.state === 'available' &&
    ['unknown', 'observed', 'fresh'].includes(result.freshness) && quote?.provider === 'debridge' &&
    quote.executable === false && quote.submitted === false &&
    (quote.warning === null || quote.warning === '') &&
    usable(result) && usable(quote) && quote.amount === request.amount &&
    quote.reviewUrl === destination.path && matches(quote.source, source) &&
    matches(quote.destination, destination))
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
    expiresAt, freshness: result.freshness, url: destination.url
  }
}
