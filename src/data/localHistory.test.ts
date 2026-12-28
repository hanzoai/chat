import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  getLocalTurns,
  isLocalConvoId,
  listLocalConvos,
  mergeConvos,
  saveLocalTurn,
  type StoreLike,
} from './localHistory.ts'

function memoryStorage(): StoreLike {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v)
    },
  }
}

test('saves and reloads local conversation turns in newest-first order', () => {
  const storage = memoryStorage()
  const id = saveLocalTurn(
    {
      prompt: 'Explain $E = mc^2$ briefly',
      answer: 'Energy equals mass times $c^2$.',
      now: '2026-12-28T10:00:00.000Z',
    },
    storage,
  )

  assert.equal(isLocalConvoId(id), true)

  saveLocalTurn(
    {
      id,
      prompt: 'Give a TypeScript example',
      answer: '```ts\nconst c = 299792458\n```',
      now: '2026-12-28T10:05:00.000Z',
    },
    storage,
  )

  const list = listLocalConvos(storage)
  assert.equal(list.length, 1)
  assert.equal(list[0].conversationId, id)
  assert.equal(list[0].title, 'Explain $E = mc^2$ briefly')

  const turns = getLocalTurns(id, storage)
  assert.equal(turns.length, 4)
  assert.deepEqual(
    turns.map((t) => [t.role, t.text]),
    [
      ['user', 'Explain $E = mc^2$ briefly'],
      ['assistant', 'Energy equals mass times $c^2$.'],
      ['user', 'Give a TypeScript example'],
      ['assistant', '```ts\nconst c = 299792458\n```'],
    ],
  )
  assert.equal(turns[2].parentMessageId, turns[1].messageId)
})

test('merges remote and local conversations without duplicates', () => {
  const merged = mergeConvos(
    [
      { conversationId: 'remote-1', title: 'Remote', updatedAt: '2026-12-28T09:00:00.000Z' },
      { conversationId: 'local-1', title: 'Local Older', updatedAt: '2026-12-28T08:00:00.000Z' },
    ],
    [{ conversationId: 'local-1', title: 'Local Newer', updatedAt: '2026-12-28T11:00:00.000Z' }],
  )

  assert.deepEqual(
    merged.map((c) => [c.conversationId, c.title]),
    [
      ['local-1', 'Local Newer'],
      ['remote-1', 'Remote'],
    ],
  )
})
