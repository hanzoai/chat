export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'type' | 'plain'

export interface Token {
  kind: TokenKind
  value: string
}

const KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'def',
  'default',
  'defer',
  'delete',
  'do',
  'elif',
  'else',
  'enum',
  'except',
  'export',
  'extends',
  'false',
  'finally',
  'fn',
  'for',
  'from',
  'func',
  'function',
  'go',
  'if',
  'impl',
  'import',
  'in',
  'instanceof',
  'interface',
  'is',
  'lambda',
  'let',
  'loop',
  'match',
  'mod',
  'mut',
  'new',
  'nil',
  'None',
  'not',
  'null',
  'or',
  'package',
  'pass',
  'pub',
  'raise',
  'return',
  'select',
  'self',
  'static',
  'struct',
  'super',
  'switch',
  'this',
  'throw',
  'trait',
  'true',
  'True',
  'False',
  'try',
  'type',
  'typeof',
  'undefined',
  'use',
  'var',
  'void',
  'while',
  'with',
  'yield',
  'SELECT',
  'FROM',
  'WHERE',
  'JOIN',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'ORDER',
  'BY',
  'LIMIT',
])

const HASH_COMMENT_LANGS = new Set([
  'py',
  'python',
  'sh',
  'bash',
  'zsh',
  'shell',
  'yaml',
  'yml',
  'toml',
  'rb',
  'ruby',
  'r',
  'dockerfile',
  'makefile',
])

const TOKEN_RE =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b0[xXbBoO][0-9a-fA-F_]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b/g

function push(tokens: Token[], kind: TokenKind, value: string): void {
  if (!value) return
  const last = tokens[tokens.length - 1]
  if (last && last.kind === 'plain' && kind === 'plain') {
    last.value += value
    return
  }
  tokens.push({ kind, value })
}

/**
 * Lightweight tokenizer for fenced code blocks, safe across web and React Native Web.
 */
export function tokenize(code: string, language = ''): Token[] {
  if (!code) return []

  const lang = language.trim().toLowerCase()
  const hashComments = HASH_COMMENT_LANGS.has(lang)
  const pattern = hashComments
    ? new RegExp(`#[^\\n]*|${TOKEN_RE.source}`, 'g')
    : new RegExp(TOKEN_RE.source, 'g')

  const tokens: Token[] = []
  let cursor = 0

  for (const match of code.matchAll(pattern)) {
    const idx = match.index ?? 0
    if (idx > cursor) push(tokens, 'plain', code.slice(cursor, idx))

    const raw = match[0]
    let kind: TokenKind = 'plain'
    if (raw.startsWith('//') || raw.startsWith('/*') || (hashComments && raw.startsWith('#'))) {
      kind = 'comment'
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('`')) {
      kind = 'string'
    } else if (/^\d/.test(raw)) {
      kind = 'number'
    } else if (KEYWORDS.has(raw)) {
      kind = 'keyword'
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(raw)) {
      kind = 'type'
    }

    push(tokens, kind, raw)
    cursor = idx + raw.length
  }

  if (cursor < code.length) push(tokens, 'plain', code.slice(cursor))
  return tokens
}
