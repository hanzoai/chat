import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const ROOT = resolve(import.meta.dirname, '..')
const DIST = join(ROOT, 'dist')
const ENGINE_PORT = Number(process.env.HANZO_ENGINE_PORT ?? 1234)

const MIME: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function startStaticServer(): Promise<{ server: Server; url: string }> {
  if (!existsSync(join(DIST, 'index.html'))) {
    throw new Error('dist/index.html missing — run `VITE_HANZO_API=http://127.0.0.1:1234 pnpm build` first')
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0]
      let target = join(DIST, reqPath === '/' ? 'index.html' : reqPath)
      if (!existsSync(target) || statSync(target).isDirectory()) {
        target = join(DIST, 'index.html')
      }
      const ext = extname(target)
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' })
      res.end(readFileSync(target))
    })
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}` })
    })
  })
}

interface RecordedRequest {
  method: string
  url: string
  body?: { model?: string; stream?: boolean; messages?: Array<{ role: string; content: string }> }
}

function startMockEngine(port: number): Promise<{ server: Server; requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = []

  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', '*')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const url = req.url ?? '/'
      if (url.startsWith('/v1/models')) {
        requests.push({ method: req.method ?? 'GET', url })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'hanzo-local', object: 'model', created: 1797000000, owned_by: 'hanzo-engine' },
            ],
          }),
        )
        return
      }

      if (url.startsWith('/v1/chat/completions') && req.method === 'POST') {
        let raw = ''
        req.on('data', (chunk) => {
          raw += chunk
        })
        req.on('end', () => {
          const parsed = JSON.parse(raw || '{}') as RecordedRequest['body']
          requests.push({ method: 'POST', url, body: parsed })

          const turnCount = parsed?.messages?.length ?? 0
          const chunks =
            turnCount <= 1
              ? [
                  { choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] },
                  {
                    choices: [
                      {
                        index: 0,
                        delta: {
                          content:
                            '## Streaming Verified\n\nHere is **Markdown** and inline math $E = mc^2$:\n\n',
                        },
                        finish_reason: null,
                      },
                    ],
                  },
                  {
                    choices: [
                      {
                        index: 0,
                        delta: { content: '$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\n' },
                        finish_reason: null,
                      },
                    ],
                  },
                  {
                    choices: [
                      {
                        index: 0,
                        delta: {
                          content: '```ts\nconst label: string = "ok"\nconst speed: number = 299792458\nreturn speed\n```\n',
                        },
                        finish_reason: null,
                      },
                    ],
                  },
                  { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
                ]
              : [
                  { choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] },
                  {
                    choices: [
                      { index: 0, delta: { content: 'Second turn persisted cleanly.' }, finish_reason: null },
                    ],
                  },
                  { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
                ]

          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          })

          let idx = 0
          const timer = setInterval(() => {
            if (idx >= chunks.length) {
              clearInterval(timer)
              res.write('data: [DONE]\n\n')
              res.end()
              return
            }
            res.write(
              `data: ${JSON.stringify({ id: 'cmpl-e2e', object: 'chat.completion.chunk', ...chunks[idx] })}\n\n`,
            )
            idx++
          }, 20)
        })
        return
      }

      // Simulate local hanzo-engine without remote /v1/agents/chat/conversations storage
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not implemented on local engine' }))
    })
    server.once('error', rejectPromise)
    server.listen(port, '127.0.0.1', () => resolvePromise({ server, requests }))
  })
}

test('static SPA streams markdown, highlighted code, KaTeX math, and persists local history across reloads', async ({
  page,
}) => {
  const staticApp = await startStaticServer()
  const engine = await startMockEngine(ENGINE_PORT)
  const pageErrors: string[] = []
  page.on('pageerror', (err) => pageErrors.push(err.message))

  try {
    await page.goto(staticApp.url, { waitUntil: 'domcontentloaded' })
    const compose = page.locator('[data-testid="compose"] textarea')
    await expect(compose).toBeVisible({ timeout: 15_000 })

    // Verify /v1/models hit the local engine address compiled via VITE_HANZO_API
    await expect
      .poll(() => engine.requests.some((r) => r.url.startsWith('/v1/models')))
      .toBe(true)

    // Verify draft persistence across reload
    await compose.fill('Draft survival check')
    await page.waitForFunction(() => window.localStorage.getItem('textDraft_new') === 'Draft survival check')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('[data-testid="compose"] textarea')).toHaveValue('Draft survival check', {
      timeout: 15_000,
    })

    // Send first prompt and verify streaming Markdown, KaTeX math, and syntax-highlighted code
    const prompt1 = 'Verify markdown, syntax highlighting, and KaTeX'
    await page.locator('[data-testid="compose"] textarea').fill(prompt1)
    await page.locator('[data-testid="compose"] textarea').press('Enter')

    await expect(page.getByRole('heading', { name: 'Streaming Verified' })).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('strong', { hasText: 'Markdown' })).toBeVisible()

    // KaTeX inline & block math rendered into .katex nodes
    await expect(page.locator('.katex').first()).toBeVisible()
    await expect(page.locator('.katex-display')).toBeVisible()

    // Wait for stream completion and local conversation save
    await expect(page.locator('[data-testid="compose"] textarea')).toBeEnabled({ timeout: 10_000 })

    // Syntax-highlighted code block renders language label and multiple token colors
    const codeSlot = page.locator('[data-slot="code"]').first()
    await expect(codeSlot).toBeVisible()
    await expect(codeSlot).toContainText('const speed: number = 299792458')
    await expect
      .poll(async () =>
        codeSlot.evaluate((el) => {
          const spans = Array.from(el.querySelectorAll('span'))
          return Array.from(new Set(spans.map((s) => getComputedStyle(s).color))).length
        }),
      )
      .toBeGreaterThanOrEqual(4)

    // Local conversation saved and navigated to /c/local-...
    await expect(page).toHaveURL(/\/c\/local-/, { timeout: 10_000 })
    await expect(page.getByRole('button', { name: prompt1 })).toBeVisible()
    const savedUrl = page.url()

    // Reload page and confirm conversation, sidebar item, code block, and KaTeX persist
    await page.reload({ waitUntil: 'domcontentloaded' })
    expect(page.url()).toBe(savedUrl)
    await expect(page.getByRole('button', { name: prompt1 })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(prompt1).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('heading', { name: 'Streaming Verified' })).toBeVisible()
    await expect(page.locator('.katex-display')).toBeVisible()
    await expect(page.locator('[data-slot="code"]').first()).toContainText('const speed: number = 299792458')

    // Send follow-up turn in the same persisted local conversation and wait for stream completion
    const prompt2 = 'Follow-up turn check'
    await page.locator('[data-testid="compose"] textarea').fill(prompt2)
    await page.locator('[data-testid="compose"] textarea').press('Enter')
    await expect(page.getByText('Second turn persisted cleanly.')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[data-testid="compose"] textarea')).toBeEnabled({ timeout: 10_000 })

    const completionCalls = engine.requests.filter((r) => r.url.startsWith('/v1/chat/completions'))
    expect(completionCalls.length).toBe(2)
    expect(completionCalls[1].body?.messages?.length).toBe(3)
    expect(completionCalls[1].body?.stream).toBe(true)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Second turn persisted cleanly.')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('heading', { name: 'Streaming Verified' })).toBeVisible()

    expect(pageErrors).toEqual([])
  } finally {
    await new Promise<void>((r) => staticApp.server.close(() => r()))
    await new Promise<void>((r) => engine.server.close(() => r()))
  }
})
