import { expect, test } from '@playwright/test'

const API_ORIGIN = 'http://127.0.0.1:1234'

const sse = (chunks: object[]): string =>
  chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'

const delta = (d: Record<string, unknown>, finish: string | null = null) => ({
  id: 'chatcmpl-smoke-1',
  object: 'chat.completion.chunk',
  created: 1700000000,
  model: 'enso-auto',
  choices: [{ index: 0, delta: d, finish_reason: finish }],
})

test('static SPA streams Markdown + code block from VITE_HANZO_API and persists on reload', async ({
  page,
}) => {
  type StoredMsg = { id: string; role: string; content: string; createdAt: string }
  const conversations = new Map<string, { id: string; title: string; updatedAt: string; messages: StoredMsg[] }>()

  const markdownParts = [
    '# Local Engine Reply\n\n',
    'Streaming **bold** and `inline-code`.\n\n',
    '- First item\n',
    '- Second item\n\n',
    '```ts\n',
    'export const answer = 42\n',
    '```',
  ]

  let completionsCalled = 0

  await page.route(`${API_ORIGIN}/**`, async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname

    if (req.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': '*',
        },
      })
      return
    }

    if (path === '/v1/models' && req.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          object: 'list',
          data: [{ id: 'enso-auto', object: 'model', owned_by: 'hanzo' }],
        }),
      })
      return
    }

    if (path === '/v1/chat/completions' && req.method() === 'POST') {
      completionsCalled += 1
      const chunks = [
        delta({ role: 'assistant' }),
        ...markdownParts.map((text) => delta({ content: text })),
        delta({}, 'stop'),
      ]
      await route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-origin': '*',
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        },
        body: sse(chunks),
      })
      return
    }

    if (path === '/v1/agents/chat/conversations' && req.method() === 'GET') {
      const list = Array.from(conversations.values()).map(({ id, title, updatedAt }) => ({
        id,
        title,
        updatedAt,
      }))
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ conversations: list }),
      })
      return
    }

    if (path === '/v1/agents/chat/conversations' && req.method() === 'POST') {
      const body = req.postDataJSON() as {
        conversationId?: string
        messages: Array<{ role: string; content: string }>
      }
      const id = body.conversationId || 'conv-smoke-1'
      const now = new Date().toISOString()
      const existing = conversations.get(id) ?? {
        id,
        title: body.messages[0]?.content.slice(0, 40) || 'Smoke Chat',
        updatedAt: now,
        messages: [],
      }
      body.messages.forEach((m, idx) => {
        existing.messages.push({
          id: `msg-${existing.messages.length + idx + 1}`,
          role: m.role,
          content: m.content,
          createdAt: now,
        })
      })
      existing.updatedAt = now
      conversations.set(id, existing)

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ conversationId: id }),
      })
      return
    }

    if (path.startsWith('/v1/agents/chat/conversations/') && req.method() === 'GET') {
      const id = decodeURIComponent(path.slice('/v1/agents/chat/conversations/'.length))
      const convo = conversations.get(id)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(convo ?? { id, messages: [] }),
      })
      return
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: { message: `Unmocked route: ${req.method()} ${path}` } }),
    })
  })

  await page.goto('/')

  const input = page.getByPlaceholder('Ask anything')
  await expect(input).toBeVisible()

  await input.fill('Hello local engine!')
  await input.press('Enter')

  // Verify user prompt and streamed Markdown + code block render
  await expect(page.getByText('Hello local engine!')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Local Engine Reply' })).toBeVisible()
  await expect(page.getByText('bold')).toBeVisible()
  await expect(page.getByText('inline-code')).toBeVisible()
  await expect(page.getByText('First item')).toBeVisible()
  await expect(page.getByText('export const answer = 42')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Canvas' })).toBeVisible()

  expect(completionsCalled).toBe(1)

  // Wait for threads.record to navigate to /c/conv-smoke-1
  await page.waitForURL('**/c/conv-smoke-1')

  // Reload and verify persistence from /v1/agents/chat/conversations/conv-smoke-1
  await page.reload()
  await expect(page.getByRole('paragraph').filter({ hasText: 'Hello local engine!' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Local Engine Reply' })).toBeVisible()
  await expect(page.getByText('export const answer = 42')).toBeVisible()
})
