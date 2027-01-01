import { BitpontClient } from '@bitpont/sdk'
import { formatUnits, usdc } from './bridge-invoice/amounts.mjs'
import { input, summarize } from './bridge-invoice/quote.mjs'
import { destinationFor } from './bridge-invoice/routes.mjs'

// Public identifiers on the Bitpont SOL-PERP ticket. Never send tokens to these accounts.
const marketUrl = 'https://www.bitpont.com/perps/markets/sol-perp/'
const program = 'EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih'
const account = '71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2'

function fresh(ms) {
  const age = Date.now() - ms
  if (!Number.isSafeInteger(ms) || age < -5000 || age > 30000) {
    throw Error('Missing or stale Phoenix data. Check your clock and refresh.')
  }
}

async function publicRead(url, fetchImpl) {
  const response = await fetchImpl(url, {
    redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10000)
  })
  if (response.status !== 200 || response.redirected) throw Error('Phoenix market data unavailable.')
  return response
}

// Check the contract on the hosted ticket each time. Do not follow a replacement market.
async function verifyTicket(fetchImpl) {
  const page = await publicRead(marketUrl, fetchImpl)
  const html = await page.text()
  const blocks = html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  const pages = []
  for (const [, json] of blocks) {
    const graph = JSON.parse(json)?.['@graph']
    if (Array.isArray(graph)) pages.push(...graph.filter(entry =>
      entry?.['@type'] === 'WebPage' && entry.url === marketUrl))
  }
  if (pages.length !== 1 || pages[0].about?.name !== 'SOL-PERP' ||
      pages[0].about.identifier !== account || !html.includes('<code>' + program + '</code>')) {
    throw Error('The Bitpont SOL-PERP ticket could not be matched to the reviewed Phoenix market.')
  }
}

async function phoenix(path, fetchImpl) {
  const response = await publicRead('https://perp-api.phoenix.trade/v1/' + path, fetchImpl)
  return { data: await response.json(), date: Date.parse(response.headers.get('date')) }
}

function isZeroUsdc(value) {
  return typeof value === 'string' && /^0(?:\.0{1,6})?$/.test(value)
}

// The SDK's solana-perps.markets read identifies a different program. Never join by symbol alone.
export async function reviewSolPerp(plan, { fetchImpl = fetch } = {}) {
  let gap, fields, request
  if (plan !== undefined) {
    const target = usdc(plan.targetUsdc)
    const balance = isZeroUsdc(plan.walletUsdc) ? 0n : usdc(plan.walletUsdc)
    gap = target > balance ? target - balance : 0n
    // A fully funded wallet needs no bridge input. Still validate all other amounts.
    if (gap > 0n || !isZeroUsdc(plan.sendUsdc)) {
      fields = { send: plan.sendUsdc, destination: 'solana' }
      request = input(fields)
    }
  }

  const [snapshot, latest] = await Promise.all([
    phoenix('exchange/snapshot', fetchImpl), phoenix('market/SOL/stats/latest', fetchImpl),
    verifyTicket(fetchImpl)
  ])
  const { exchange, markets, slot } = snapshot.data
  const stats = latest.data
  const observed = typeof stats.timestamp_ms === 'string' && /^\d{13}$/.test(stats.timestamp_ms)
    ? Number(stats.timestamp_ms) : NaN
  const checkTimes = () => [snapshot.date, latest.date, observed].forEach(fresh)
  checkTimes()
  const matches = Array.isArray(markets) ? markets.filter(m =>
    m?.symbol === 'SOL' || m?.assetId === 0 || m?.marketPubkey === account) : []
  const market = matches[0]
  if (exchange?.programId !== program || exchange.usdcMint !== destinationFor('solana').token ||
      !Number.isSafeInteger(slot) || slot <= 0 || exchange.active !== true ||
      exchange.runningState !== 'active' || typeof exchange.gated !== 'boolean' ||
      matches.length !== 1 || market.symbol !== 'SOL' || market.assetId !== 0 ||
      market.marketPubkey !== account || market.marketStatus !== 'active' ||
      market.isolatedOnly !== false || market.baseLotsDecimals !== 2 || market.tickSize !== 100 ||
      market.fundingConfig?.fundingIntervalSeconds !== 3600 || stats.symbol !== 'SOL' ||
      ![stats.mark_price, stats.oracle_price].every(p => Number.isFinite(p) && p > 0) ||
      !Number.isFinite(stats.current_funding_rate)) {
    throw Error('Phoenix SOL-PERP is inactive or its identity, terms or prices could not be verified.')
  }
  const result = {
    venue: 'Phoenix', network: 'Solana', contract: 'SOL-PERP', marketUrl, marketAccount: account,
    slot, observedAt: new Date(observed).toISOString(), accessGated: exchange.gated,
    markUsd: stats.mark_price, oracleUsd: stats.oracle_price, hourlyFundingPct: stats.current_funding_rate,
    sizeStepSol: '0.01', tickUsd: '0.01', depositMint: exchange.usdcMint,
    feeSchedule: 'https://www.bitpont.com/fees/#section-5',
    notice: 'Check access before funding. Funding is an estimate. Trading fees apply to fills. Wallet USDC requires a separate deposit. Keep SOL for fees.'
  }
  if (plan === undefined) return result
  result.walletGapUsdc = formatUnits(gap)
  if (gap === 0n) return result

  const api = new BitpontClient({ publicAccess: true, retries: 0, timeoutMs: 15000, fetchImpl })
  const quote = await api.agent('bridgeQuote', request)
  checkTimes()
  const q = summarize(quote, fields)
  if (quote.data.source.isVerified !== true || quote.data.destination.isVerified !== true) {
    throw Error('Unverified bridge asset.')
  }
  const minimum = BigInt(q.minimum)
  result.bridge = {
    route: 'Arbitrum USDC to Solana USDC', inputUsdc: fields.send,
    estimateUsdc: q.estimate, minimumUsdc: formatUnits(minimum),
    remainingGapUsdc: formatUnits(gap > minimum ? gap - minimum : 0n),
    includedFeeUsdc: q.fee, additionalFeeEth: q.sourceFee,
    expiresAt: new Date(q.expiresAt).toISOString(), reviewUrl: q.url,
    notice: 'Quote only. Gas is extra. A null additional fee is unknown. Confirm wallet receipt before depositing.'
  }
  return result
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  try {
    if (args.length && (args.length !== 4 || args[0] !== '--quote')) {
      throw Error('Usage: node examples/sol-perp.mjs [--quote targetUsdc walletUsdc sendUsdc]')
    }
    const [, targetUsdc, walletUsdc, sendUsdc] = args
    const plan = args.length ? { targetUsdc, walletUsdc, sendUsdc } : undefined
    console.log(JSON.stringify(await reviewSolPerp(plan), null, 2))
  } catch (error) {
    console.error(error.code ?? 'NO_PREVIEW', error.message)
    process.exitCode = 1
  }
}
