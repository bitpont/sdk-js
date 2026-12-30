import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { BitpontClient } from '@bitpont/sdk'
import { input, summarize } from './quote.mjs'

const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/amounts.mjs', ['amounts.mjs', 'text/javascript']],
  ['/routes.mjs', ['routes.mjs', 'text/javascript']]
])

export function demoServer(client = new BitpontClient({
  publicAccess: true, retries: 0, timeoutMs: 20000
})) {
  let busy = false
  let next = 0
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const host = '127.0.0.1:' + server.address().port
    if (req.headers.host !== host) return json(403, { error: 'Local requests only.' })
    if (req.method === 'GET' && pages.has(req.url)) {
      const [file, type] = pages.get(req.url)
      try {
        const data = await readFile(new URL(file, import.meta.url))
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
        return res.end(data)
      } catch {
        return json(500, { error: 'Example file unavailable.' })
      }
    }
    if (req.method !== 'POST' || req.url !== '/estimate') return json(404, { error: 'Unknown path.' })
    if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') {
      return json(403, { error: 'Use the local form.' })
    }
    if (!(Number(req.headers['content-length']) <= 256)) return json(413, { error: 'Request too large.' })
    let request, fields
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      fields = JSON.parse(body)
      request = input(fields)
    } catch {
      return json(400, { error: 'Check the destination and the USDC amount.' })
    }
    if (busy || Date.now() < next) return json(429, { error: 'Please wait before requesting another estimate.' })
    busy = true
    next = Date.now() + 3000
    try {
      const result = await client.agent('bridgeQuote', request)
      json(200, summarize(result, fields))
    } catch (error) {
      if (error.status === 429) {
        const wait = Number.isSafeInteger(error.retryAfterSeconds) ? Math.max(3, error.retryAfterSeconds) : 60
        next = Date.now() + wait * 1000
        return json(429, { error: 'Rate limit reached. Wait ' + wait + ' seconds.' })
      }
      if (error.code === 'ROUTE_UNAVAILABLE') return json(422, { error: 'No direct deBridge route for this request.' })
      json(502, { error: 'No usable quote. The response was unavailable, expired or did not match this route.' })
    } finally {
      busy = false
    }
  })
  server.requestTimeout = 10000
  return server
}

if (import.meta.main) {
  const app = demoServer()
  app.listen(0, '127.0.0.1', () => {
    console.log('Open http://127.0.0.1:' + app.address().port + '/  ·  Press Ctrl+C to stop.')
  })
}
