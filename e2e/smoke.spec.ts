import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const DIST_DIR = resolve(import.meta.dirname, '..', 'dist')

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

function startStaticDistServer(): Promise<{ server: Server; url: string }> {
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0]
      let filePath = join(DIST_DIR, reqPath === '/' ? 'index.html' : reqPath)
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = join(DIST_DIR, 'index.html')
      }
      const ext = extname(filePath)
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      res.end(readFileSync(filePath))
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}` })
    })
  })
}

function startMockEngine(): Promise<{
  server: Server
  port: number
  completionsSeen: Array<{ url: string; body: unknown }>
}> {
  const completionsSeen: Array<{ url: string; body: unknown }> = []
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', '*')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const url = req.url || '/'
      if (url.startsWith('/v1/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            object: 'list',
            data: [{ id: 'hanzo-local', object: 'model', created: 1797000000, owned_by: 'hanzo-engine' }],
          }),
        )
        return
      }

      if (url.startsWith('/v1/chat/completions') && req.method === 'POST') {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          try {
            completionsSeen.push({ url, body: JSON.parse(raw || '{}') })
          } catch {
            completionsSeen.push({ url, body: raw })
          }
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          })
          const chunks = [
            { choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] },
            { choices: [{ index: 0, delta: { content: '**Streamed** answer:\n\n' }, finish_reason: null }] },
            { choices: [{ index: 0, delta: { content: '```ts\nconst ok = true\n```\n' }, finish_reason: null }] },
            { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          ]
          for (const ch of chunks) {
            res.write(`data: ${JSON.stringify({ id: 'cmpl-smoke', object: 'chat.completion.chunk', ...ch })}\n\n`)
          }
          res.write('data: [DONE]\n\n')
          res.end()
        })
        return
      }

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, items: [], conversations: [] }))
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolvePromise({ server, port: addr.port, completionsSeen })
    })
  })
}

test.describe('Hanzo Chat static SPA smoke suite', () => {
  test('boots cleanly, streams Markdown/code from local engine, and persists local state across reload', async ({
    page,
  }) => {
    const dist = await startStaticDistServer()
    const engine = await startMockEngine()
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    // Intercept localhost:1234 or api.hanzo.ai calls and forward to our ephemeral mock engine
    await page.route('**/v1/**', async (route) => {
      const req = route.request()
      const targetUrl = req.url().replace(/^https?:\/\/[^/]+/, `http://127.0.0.1:${engine.port}`)
      const resp = await page.request.fetch(targetUrl, {
        method: req.method(),
        headers: req.headers(),
        data: req.postDataBuffer() ?? undefined,
      })
      await route.fulfill({ response: resp })
    })

    try {
      await page.goto(dist.url, { waitUntil: 'domcontentloaded' })
      const compose = page.locator('[data-testid="compose"] textarea')
      await expect(compose).toBeVisible({ timeout: 15_000 })

      // Verify draft persistence across reload before sending (draft.ts settles after 300ms)
      await compose.fill('Draft persistence check')
      await page.waitForFunction(() => window.localStorage.getItem('textDraft_new') === 'Draft persistence check')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.locator('[data-testid="compose"] textarea')).toHaveValue('Draft persistence check', {
        timeout: 15_000,
      })

      // Send a prompt and verify streaming Markdown + code block render
      await page.locator('[data-testid="compose"] textarea').fill('Show streamed TypeScript snippet')
      await page.locator('[data-testid="compose"] textarea').press('Enter')

      await expect(page.getByText('Streamed', { exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(page.getByText('const ok = true')).toBeVisible({ timeout: 15_000 })
      expect(engine.completionsSeen.length).toBeGreaterThanOrEqual(1)
      expect(pageErrors).toEqual([])
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      dist.server.closeAllConnections?.()
      engine.server.closeAllConnections?.()
      dist.server.close()
      engine.server.close()
    }
  })
})
