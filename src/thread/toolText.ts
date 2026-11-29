/**
 * Tool invocations a model leaked into prose.
 *
 * Some gateways answer with `{"tool":"fs","args":{...}}` in `content` instead of
 * a `tool_calls` delta. The fold takes a string at its word, so the envelope
 * reaches the thread as a text part and the renderer prints it as markdown. This
 * is the crossing back: a text part is re-read as a tool call when a WHOLE line
 * of it is that envelope. Nothing is parsed until the object is complete and
 * carries both a name and arguments, so half a streamed object and prose that
 * merely contains braces are left exactly as they arrived.
 */
import type { Part, ToolCall } from '../data/types.ts'

const ARGS = ['args', 'arguments', 'params', 'input'] as const

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** End of the object opened at `start`, or -1 while it is still incomplete. */
const closing = (text: string, start: number): number => {
  let depth = 0
  let quoted = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') quoted = false
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return i + 1
  }
  return -1
}

/** One complete envelope at the start of `text`, and where it ends. */
const envelope = (text: string): { call: ToolCall; end: number } | null => {
  if (!text.startsWith('{')) return null
  const end = closing(text, 0)
  if (end < 0) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(0, end))
  } catch {
    return null
  }
  if (!object(parsed)) return null

  const name =
    typeof parsed.tool === 'string'
      ? parsed.tool
      : typeof parsed.name === 'string'
        ? parsed.name
        : ''
  const args = ARGS.map((key) => parsed[key]).find((value) => value !== undefined)
  if (!name || args === undefined) return null

  const call: ToolCall = {
    name,
    args: typeof args === 'string' ? args : JSON.stringify(args),
  }
  if (typeof parsed.status === 'string') call.status = parsed.status
  if (typeof parsed.output === 'string') call.output = parsed.output
  return { call, end }
}

/** A fence around the whole message is packaging, not part of the envelope. */
const unfence = (text: string): string => {
  const whole = text.trim()
  return /^```(?:json|tool_call)?[ \t]*\r?\n[\s\S]*\r?\n```[ \t]*$/i.test(whole)
    ? whole.replace(/^```[^\n]*\r?\n/, '').replace(/\r?\n```[ \t]*$/, '').trim()
    : whole
}

/** The tool a message names, or null when it is ordinary prose. */
export const toolIn = (text: string): ToolCall | null => {
  const cleaned = unfence(text)
  const found = envelope(cleaned)
  return found && found.end === cleaned.length ? found.call : null
}

/**
 * Where an unfinished envelope starts on the last line, if one does. Streaming
 * sends the object one piece at a time; showing those pieces as prose is the
 * leak this file exists to close, so the tail waits until it closes.
 */
const pending = (text: string): number => {
  const start = text.lastIndexOf('\n') + 1
  const line = text.slice(start)
  const at = line.indexOf('{')
  if (at < 0) return -1
  const candidate = line.slice(at).replace(/^\{\s+/, '{')
  const opener = ['{"tool":', '{"name":']
  if (!opener.some((one) => one.startsWith(candidate) || candidate.startsWith(one))) return -1
  return closing(line, at) < 0 ? start + at : -1
}

/** Prose with each whole-line envelope replaced by a tool part, in order. */
const split = (text: string): Part[] => {
  const wait = pending(text)
  const visible = wait >= 0 ? text.slice(0, wait) : text
  if (!visible) return []
  const whole = toolIn(visible)
  if (whole) return [{ type: 'tool_call', tool_call: whole }]

  const out: Part[] = []
  let prose = ''
  let rest = visible
  for (;;) {
    const at = rest.indexOf('{')
    if (at < 0) break

    const found = envelope(rest.slice(at))
    const line = rest.lastIndexOf('\n', at - 1) + 1
    const after = found ? rest.slice(at + found.end) : ''
    const nl = after.indexOf('\n')
    const tail = nl < 0 ? after : after.slice(0, nl)
    const wholeLine =
      rest.slice(line, at).trim() === '' && found != null && tail.trim() === ''

    if (!wholeLine) {
      // A brace in prose, an unfinished object, or words beside the object:
      // keep the brace and go on looking after it.
      prose += rest.slice(0, at + 1)
      rest = rest.slice(at + 1)
      continue
    }

    prose += rest.slice(0, at)
    if (prose) out.push({ type: 'text', text: prose })
    prose = ''
    out.push({ type: 'tool_call', tool_call: found!.call })
    rest = nl < 0 ? '' : after.slice(nl + 1)
  }
  return [...out, { type: 'text', text: prose + rest }]
}

/** The thread's parts with leaked tool envelopes classified, nothing else changed. */
export const partsWithTools = (parts: readonly Part[]): Part[] =>
  parts.flatMap((part) => (part.type === 'text' ? split(part.text) : [part]))
