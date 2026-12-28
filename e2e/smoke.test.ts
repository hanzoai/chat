/**
 * Headless CDP E2E smoke test for the static SPA build (`dist/`) against a
 * local mock `hanzo-engine` speaking `/v1/models`, `/v1/chat/completions` (SSE),
 * and `/v1/agents/chat/conversations`.
 *
 * Uses `@hanzo/browser` (native CDP, zero Playwright) inside `node --test`.
 * Run with:
 *   VITE_HANZO_API=http://127.0.0.1:1234 pnpm build && pnpm test:e2e
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { findChromeExecutable, launchChrome, Page, expect } from '@hanzo/browser'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST_DIR = path.join(ROOT, 'dist')
const DEFAULT_API = process.env.VITE_HANZO_API || 'http://127.0.0.1:1234'

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

interface StoredMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

interface StoredConversation {
  conversationId: string
  id: string
  title: string
  updatedAt: string
  messages: StoredMessage[]
}

function resolveBrowserBinary(): string {
  try {
    return findChromeExecutable()
  } catch {
    const candidates: string[] = []
    if (process.platform === 'win32') {
      const pf = process.env.PROGRAMFILES || 'C:\\Program Files'
      const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
      const localApp = process.env.LOCALAPPDATA || ''
      candidates.push(
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      )
      const edgeCore = path.join(pf86, 'Microsoft', 'EdgeCore')
      if (existsSync(edgeCore)) {
        for (const entry of readdirSync(edgeCore).sort().reverse()) {
          candidates.push(path.join(edgeCore, entry, 'msedge.exe'))
        }
      }
    }
    for (const candidate of candidates) {
      if (candidate && existsSync(candidate)) return candidate
    }
    throw new Error('No Chrome, Chromium, or Edge binary found. Set HANZO_BROWSER_BIN to your browser executable.')
  }
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      try {
        resolve(chunks.length ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function setCors(res: ServerResponse, origin: string | undefined): void {
  res.setHeader('Access-Control-Allow-Origin', origin || '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key')
  res.setHeader('Access-Control-Allow-Credentials', 'true')
}

function startStaticServer(): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      const relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '')
      const target = path.resolve(DIST_DIR, relPath)
      if (!target.startsWith(DIST_DIR)) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }
      if (relPath && existsSync(target) && statSync(target).isFile()) {
        const ext = path.extname(target).toLowerCase()
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
        res.end(readFileSync(target))
        return
      }
      const fallback = relPath ? path.join(DIST_DIR, '404.html') : path.join(DIST_DIR, 'index.html')
      res.writeHead(relPath ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(readFileSync(fallback))
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      assert.ok(addr && typeof addr === 'object')
      resolve({ server, url: `http://127.0.0.1:${addr.port}` })
    })
  })
}

function startMockEngine(apiUrl: URL): Promise<{
  server: http.Server
  conversations: Map<string, StoredConversation>
  completionBodies: Array<Record<string, unknown>>
}> {
  const conversations = new Map<string, StoredConversation>()
  const completionBodies: Array<Record<string, unknown>> = []
  let seq = 1

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      setCors(res, req.headers.origin)
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const reqUrl = new URL(req.url || '/', apiUrl.origin)
      if (req.method === 'GET' && reqUrl.pathname === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'zen-smoke', object: 'model', owned_by: 'hanzo' }] }))
        return
      }

      if (req.method === 'POST' && reqUrl.pathname === '/v1/chat/completions') {
        const body = await readJsonBody(req)
        completionBodies.push(body)
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        })
        const chunks = [
          { role: 'assistant', content: '**Streamed** answer from local engine.\n\n' },
          { content: '```ts\nconst verified = 42\n```\n' },
        ]
        for (const delta of chunks) {
          res.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl-smoke-1',
              object: 'chat.completion.chunk',
              model: 'zen-smoke',
              choices: [{ index: 0, delta, finish_reason: null }],
            })}\n\n`,
          )
          await new Promise((r) => setTimeout(r, 30))
        }
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-smoke-1',
            object: 'chat.completion.chunk',
            model: 'zen-smoke',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\n`,
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      if (req.method === 'GET' && reqUrl.pathname === '/v1/agents/chat/conversations') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ conversations: Array.from(conversations.values()) }))
        return
      }

      if (req.method === 'POST' && reqUrl.pathname === '/v1/agents/chat/conversations') {
        const body = await readJsonBody(req)
        const id = typeof body.conversationId === 'string' && body.conversationId ? body.conversationId : `conv-smoke-${seq++}`
        const now = new Date().toISOString()
        const incoming = Array.isArray(body.messages) ? body.messages : []
        const existing = conversations.get(id)
        const appended: StoredMessage[] = incoming.map((m, idx) => {
          const item = m as Record<string, unknown>
          return {
            id: `${id}-m${(existing?.messages.length ?? 0) + idx + 1}`,
            role: item.role === 'user' ? 'user' : 'assistant',
            content: typeof item.content === 'string' ? item.content : '',
            createdAt: now,
          }
        })
        const firstUser = appended.find((m) => m.role === 'user')?.content ?? 'Smoke test'
        conversations.set(id, {
          conversationId: id,
          id,
          title: existing?.title ?? firstUser.slice(0, 48),
          updatedAt: now,
          messages: [...(existing?.messages ?? []), ...appended],
        })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ conversationId: id }))
        return
      }

      const match = /^\/v1\/agents\/chat\/conversations\/([^/]+)$/.exec(reqUrl.pathname)
      if (req.method === 'GET' && match) {
        const convo = conversations.get(decodeURIComponent(match[1]))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(convo ?? { messages: [] }))
        return
      }

      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: `Unhandled route: ${req.method} ${reqUrl.pathname}` }))
    })
    server.on('error', reject)
    const port = Number(apiUrl.port || (apiUrl.protocol === 'https:' ? 443 : 80))
    server.listen(port, apiUrl.hostname, () => resolve({ server, conversations, completionBodies }))
  })
}

function assertDistBuiltForApi(apiOrigin: string): void {
  assert.ok(existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run VITE_HANZO_API=... pnpm build first')
  assert.ok(existsSync(path.join(DIST_DIR, '404.html')), 'dist/404.html missing — SPA fallback plugin did not emit 404.html')
  const assetsDir = path.join(DIST_DIR, 'assets')
  const jsFiles = readdirSync(assetsDir).filter((name) => name.endsWith('.js'))
  const hasOrigin = jsFiles.some((name) => readFileSync(path.join(assetsDir, name), 'utf8').includes(apiOrigin))
  assert.ok(hasOrigin, `Built bundle does not contain ${apiOrigin}; run VITE_HANZO_API=${apiOrigin} pnpm build`)
}

test('static SPA boots, streams Markdown/code from local engine, and persists state across reload', { timeout: 60_000 }, async () => {
  const apiUrl = new URL(DEFAULT_API)
  assertDistBuiltForApi(apiUrl.origin)

  const spa = await startStaticServer()
  const engine = await startMockEngine(apiUrl)
  const browser = await launchChrome({
    executablePath: resolveBrowserBinary(),
    headless: true,
    noWebmcp: true,
    args: process.platform === 'linux' ? ['--no-sandbox'] : [],
  })

  const pageErrors: string[] = []
  try {
    const { targetId } = await browser.connection.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
    })
    const { sessionId } = await browser.connection.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    })

    await browser.connection.send('Page.enable', {}, sessionId)
    await browser.connection.send('Runtime.enable', {}, sessionId)
    browser.connection.on('Runtime.exceptionThrown', (params, sid) => {
      if (sid === sessionId) {
        pageErrors.push(params?.exceptionDetails?.text || 'Uncaught exception')
      }
    })

    const page = new Page(browser.connection, sessionId, spa.url)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(spa.url)

    const textarea = page.locator('[data-testid="compose"] textarea')
    await expect(textarea).toBeVisible({ timeout: 15_000 })

    // 1. Verify draft persistence across reload via localStorage.
    await textarea.fill('unsent draft check')
    await page.waitForTimeout(450)
    const savedDraft = await page.evaluate<string | null>(() => window.localStorage.getItem('textDraft_new'))
    assert.equal(savedDraft, 'unsent draft check')
    await page.goto(spa.url)
    await expect(page.locator('[data-testid="compose"] textarea')).toHaveValue('unsent draft check', { timeout: 10_000 })

    // 2. Submit a prompt and verify SSE streaming renders Markdown and fenced code.
    const promptText = 'hello local engine'
    await page.locator('[data-testid="compose"] textarea').fill(promptText)
    await page.locator('[data-testid="compose"] textarea').press('Enter')

    await expect(page.locator('strong')).toContainText('Streamed', { timeout: 15_000 })
    await expect(page.getByText('const verified = 42')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('ts', { exact: true })).toBeVisible({ timeout: 10_000 })

    assert.equal(engine.completionBodies.length, 1)
    assert.equal(engine.completionBodies[0]?.stream, true)

    // 3. Verify thread record navigates to /c/:id and reload restores transcript.
    await expect(page).toHaveURL(/\/c\/conv-smoke-1$/, { timeout: 10_000 })
    assert.equal(engine.conversations.size, 1)

    await page.goto(`${spa.url}/c/conv-smoke-1`)
    await expect(page.getByText(promptText)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Streamed answer from local engine.')).toBeVisible({ timeout: 15_000 })

    assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join('; ')}`)
  } finally {
    await browser.close()
    await new Promise<void>((resolve) => spa.server.close(() => resolve()))
    await new Promise<void>((resolve) => engine.server.close(() => resolve()))
  }
})
