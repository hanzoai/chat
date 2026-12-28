import assert from 'node:assert/strict'
import { test } from 'node:test'

import { tokenize } from './highlight.ts'

test('tokenizes TypeScript keywords, types, strings, numbers, and comments losslessly', () => {
  const sample = `// greet\nconst x: Response = "hi" + 42`
  const tokens = tokenize(sample, 'ts')

  assert.equal(tokens.map((t) => t.value).join(''), sample)
  assert.deepEqual(
    tokens.filter((t) => t.kind !== 'plain'),
    [
      { kind: 'comment', value: '// greet' },
      { kind: 'keyword', value: 'const' },
      { kind: 'type', value: 'Response' },
      { kind: 'string', value: '"hi"' },
      { kind: 'number', value: '42' },
    ],
  )
})

test('recognizes hash comments only for hash-comment languages', () => {
  const python = tokenize('# note\nreturn 1', 'python')
  assert.equal(python[0]?.kind, 'comment')
  assert.ok(python.some((t) => t.kind === 'keyword' && t.value === 'return'))

  const ts = tokenize('# not comment\nconst a = 1', 'ts')
  assert.notEqual(ts[0]?.kind, 'comment')
})
