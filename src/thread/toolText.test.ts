/**
 * The crossing from leaked JSON back to a tool card.
 *
 * Pure: no DOM, no React. The thread re-classifies text parts on every render,
 * so these are the parts the renderer sees, including a stored turn that has
 * only a plain string.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Part } from '../data/types.ts'

import { partsWithTools, toolIn } from './toolText.ts'

const text = (source: string): Part[] => [{ type: 'text', text: source }]

const calls = (parts: Part[]) =>
  parts.filter((p) => p.type === 'tool_call').map((p) => (p.type === 'tool_call' ? p.tool_call : null))

test('a bare JSON tool envelope becomes a tool call, not prose', () => {
  const source = '{"tool":"fs","args":{"action":"list","path":""}}'
  assert.deepEqual(partsWithTools(text(source)), [
    {
      type: 'tool_call',
      tool_call: { name: 'fs', args: '{"action":"list","path":""}' },
    },
  ])
  assert.deepEqual(toolIn(source), { name: 'fs', args: '{"action":"list","path":""}' })
})

test('the exact leaked screenshot envelope is classified, not shown as text', () => {
  const source = '{"tool":"fs","args":{"action":"list","path":"."}}'
  assert.deepEqual(partsWithTools(text(source)), [
    {
      type: 'tool_call',
      tool_call: { name: 'fs', args: '{"action":"list","path":"."}' },
    },
  ])
  assert.deepEqual(toolIn(source), { name: 'fs', args: '{"action":"list","path":"."}' })
})

test('a fenced envelope is a tool call too', () => {
  const source = '```json\n{"tool":"query_sql","args":{"q":"select 1"}}\n```'
  assert.deepEqual(calls(partsWithTools(text(source))), [
    { name: 'query_sql', args: '{"q":"select 1"}' },
  ])
})

test('the other spellings of name and arguments parse the same way', () => {
  assert.deepEqual(toolIn('{"name":"git_status","arguments":"{}"}'), {
    name: 'git_status',
    args: '{}',
  })
  for (const key of ['args', 'arguments', 'params', 'input']) {
    assert.equal(toolIn(`{"tool":"fs","${key}":{"path":"."}}`)?.name, 'fs')
  }
})

test('status and output ride along when the envelope carries them', () => {
  assert.deepEqual(toolIn('{"tool":"fs","args":{},"status":"completed","output":"ok"}'), {
    name: 'fs',
    args: '{}',
    status: 'completed',
    output: 'ok',
  })
})

test('ordinary prose and other JSON are left alone', () => {
  for (const source of [
    'Just a sentence with a { brace in it.',
    'An example: {"tool":"fs","args":{}} — see the docs.',
    '{"hello":"world"}',
    'The tool was "fs".',
  ]) {
    assert.deepEqual(partsWithTools(text(source)), [{ type: 'text', text: source }], source)
    assert.equal(toolIn(source), null, source)
  }
})

test('a stream still building an envelope shows nothing rather than raw JSON', () => {
  assert.deepEqual(partsWithTools(text('Let me look.\n{"tool":"fs","args":{"pa')), [
    { type: 'text', text: 'Let me look.\n' },
  ])
  assert.equal(toolIn('{"tool":"fs"'), null)
})

test('prose around whole-line envelopes stays prose, in order', () => {
  const source =
    'Let me look.\n{"tool":"fs","args":{"action":"list"}}\nHere is what I found.'
  assert.deepEqual(partsWithTools(text(source)), [
    { type: 'text', text: 'Let me look.\n' },
    { type: 'tool_call', tool_call: { name: 'fs', args: '{"action":"list"}' } },
    { type: 'text', text: 'Here is what I found.' },
  ])
})

test('two envelopes in one text part become two tool calls', () => {
  const parts = partsWithTools(
    text('{"tool":"one","args":{}}\n{"tool":"two","args":{}}'),
  )
  assert.deepEqual(calls(parts), [
    { name: 'one', args: '{}' },
    { name: 'two', args: '{}' },
  ])
})

test('streaming tool_calls and every other part type pass through untouched', () => {
  const parts: Part[] = [
    { type: 'tool_call', tool_call: { name: 'search', args: '{"q":"lux"}' } },
    { type: 'think', think: 'reasoning' },
    { type: 'error', error: 'nope' },
    { type: 'image_url', image_url: { url: 'https://example.com/a.png' } },
  ]
  assert.deepEqual(partsWithTools(parts), parts)
})

test('classification does not mutate the parts it was given', () => {
  const before = text('{"tool":"fs","args":{}}')
  partsWithTools(before)
  assert.deepEqual(before, [{ type: 'text', text: '{"tool":"fs","args":{}}' }])
})
