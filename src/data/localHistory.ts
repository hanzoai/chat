import type { Convo, Message, Part } from './types.ts'

export const LOCAL_PREFIX = 'local-'
const STORAGE_KEY = 'hanzo.chat.local.convos'
const MAX_CONVOS = 50
const MAX_TITLE = 80

export type StoreLike = Pick<Storage, 'getItem' | 'setItem'>

interface StoredConvo {
  conversationId: string
  title: string
  updatedAt: string
  messages: Message[]
}

export const isLocalConvoId = (id: string | null | undefined): boolean =>
  typeof id === 'string' && id.startsWith(LOCAL_PREFIX)

function defaultStorage(): StoreLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readRecords(storage: StoreLike | null = defaultStorage()): StoredConvo[] {
  if (!storage) return []
  let raw: string | null = null
  try {
    raw = storage.getItem(STORAGE_KEY)
  } catch {
    return []
  }
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is StoredConvo =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as StoredConvo).conversationId === 'string' &&
        Array.isArray((item as StoredConvo).messages),
    )
  } catch {
    return []
  }
}

function writeRecords(records: StoredConvo[], storage: StoreLike | null = defaultStorage()): void {
  if (!storage) return
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(records.slice(0, MAX_CONVOS)))
  } catch {
    /* Ignore quota / sandbox storage errors without crashing the UI. */
  }
}

function stamp(updatedAt?: string): number {
  const ms = Date.parse(updatedAt ?? '')
  return Number.isNaN(ms) ? 0 : ms
}

function deriveTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim()
  if (!clean) return 'New chat'
  return clean.length > MAX_TITLE ? `${clean.slice(0, MAX_TITLE - 1)}…` : clean
}

export function listLocalConvos(storage?: StoreLike | null): Convo[] {
  return readRecords(storage)
    .slice()
    .sort((a, b) => stamp(b.updatedAt) - stamp(a.updatedAt))
    .map(({ conversationId, title, updatedAt }) => ({
      conversationId,
      title,
      updatedAt,
    }))
}

export function getLocalTurns(id: string, storage?: StoreLike | null): Message[] {
  const found = readRecords(storage).find((c) => c.conversationId === id)
  return found ? found.messages : []
}

export function saveLocalTurn(
  input: {
    id?: string | null
    prompt: string
    answer: string
    content?: Part[]
    title?: string
    now?: string
  },
  storage?: StoreLike | null,
): string {
  const records = readRecords(storage)
  const now = input.now ?? new Date().toISOString()
  const existing = input.id
    ? records.find((c) => c.conversationId === input.id)
    : undefined
  const conversationId =
    existing?.conversationId ??
    (input.id && isLocalConvoId(input.id) ? input.id : `${LOCAL_PREFIX}${crypto.randomUUID()}`)

  const prev = existing?.messages ?? []
  const lastId = prev.length > 0 ? prev[prev.length - 1].messageId : null
  const userMsgId = crypto.randomUUID()
  const assistantMsgId = crypto.randomUUID()

  const userMsg: Message = {
    messageId: userMsgId,
    conversationId,
    parentMessageId: lastId,
    role: 'user',
    text: input.prompt,
    createdAt: now,
  }
  const assistantMsg: Message = {
    messageId: assistantMsgId,
    conversationId,
    parentMessageId: userMsgId,
    role: 'assistant',
    text: input.answer,
    ...(input.content && input.content.length > 0 ? { content: input.content } : {}),
    createdAt: now,
  }

  const nextRecord: StoredConvo = {
    conversationId,
    title: existing?.title || input.title || deriveTitle(input.prompt),
    updatedAt: now,
    messages: [...prev, userMsg, assistantMsg],
  }

  const nextRecords = [
    nextRecord,
    ...records.filter((c) => c.conversationId !== conversationId),
  ]
  writeRecords(nextRecords, storage)
  return conversationId
}

export function mergeConvos(remote: readonly Convo[], local: readonly Convo[]): Convo[] {
  const byId = new Map<string, Convo>()
  for (const c of [...local, ...remote]) {
    if (!c.conversationId) continue
    const prev = byId.get(c.conversationId)
    if (!prev || stamp(c.updatedAt) >= stamp(prev.updatedAt)) {
      byId.set(c.conversationId, c)
    }
  }
  return Array.from(byId.values()).sort((a, b) => stamp(b.updatedAt) - stamp(a.updatedAt))
}
