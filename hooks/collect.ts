import type { EngineInterface, SessionMessage, ToolUseSummary } from 'claude-code'

import type { Source } from './rules'

export const BLOCK_MARKER = '[prose-gate]'

const SOURCE_LIMIT = 12_000
const ASKED_LIMIT = 40
const ANSWER_LIMIT = 300
const TOTAL_LIMIT = 60_000
const DOC_EXTENSIONS = /\.(md|mdx|markdown|txt|rst|adoc)$/i
const MARKER_COMMENT = /\b(TODO|FIXME|HACK|XXX)\b/
const PUBLISHING_COMMAND = /\bgh\s+(pr|issue)\s+(create|edit|comment|review)\b|\bgit\s+commit\b/
const BODY_FILE = /(?:--body-file|--file|(?:^|\s)-F)(?:=|\s+)("[^"]+"|'[^']+'|[^\s;&|]+)/g
const FENCE = /^(```|~~~)/


export type Turn = {
  sources: Source[]
  asked: string[]
  isTruncated: boolean
}

const isPrompt = (m: SessionMessage): boolean =>
  m.role === 'user' &&
  (m.toolResults === undefined || m.toolResults.length === 0) &&
  m.text.trim() !== '' &&
  !m.text.includes(BLOCK_MARKER)

export const turnOf = (messages: readonly SessionMessage[]): SessionMessage[] => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m !== undefined && isPrompt(m)) return messages.slice(i + 1)
  }

  return [...messages]
}

const dropFences = (lines: string[]): string[] => {
  let isInFence = false

  return lines.filter(line => {
    if (FENCE.test(line.trim())) {
      isInFence = !isInFence

      return false
    }

    return !isInFence
  })
}

export const proseOf = (text: string): string =>
  dropFences(text.split('\n'))
    .filter(line => !/^\s*(>|\|)/.test(line))
    .join('\n')
    .trim()

const docOf = (text: string): string => dropFences(text.split('\n')).join('\n').trim()

const markerLinesOf = (text: string): string =>
  text
    .split('\n')
    .filter(line => MARKER_COMMENT.test(line))
    .map(line => line.trim())
    .join('\n')

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

const writtenTextOf = (use: ToolUseSummary): string => {
  const input = use.input
  switch (use.tool) {
    case 'Write':
      return str(input.content)
    case 'Edit':
      return str(input.new_string)
    case 'MultiEdit':
      return Array.isArray(input.edits)
        ? input.edits.map(edit => str((edit as Record<string, unknown>)?.new_string)).join('\n')
        : ''
    case 'NotebookEdit':
      return str(input.new_source)
    default:
      return ''
  }
}

const unquote = (path: string): string => path.replace(/^["']|["']$/g, '')

const bodyFilesOf = (command: string): string[] =>
  [...command.matchAll(BODY_FILE)].map(m => unquote(m[1] ?? '')).filter(p => p !== '' && p !== '-')

const askedOf = (use: ToolUseSummary): string[] => {
  const questions = use.input.questions
  if (!Array.isArray(questions)) return []
  const answer = (use.text ?? '').replace(/\s+/g, ' ').trim().slice(0, ANSWER_LIMIT)

  return questions.flatMap(q => {
    const text = str((q as Record<string, unknown>)?.question)
    if (text === '') return []

    return [answer === '' ? text : `${text} (answer: ${answer})`]
  })
}

const askedInSession = (messages: readonly SessionMessage[]): string[] =>
  messages
    .filter(m => m.role === 'assistant')
    .flatMap(m => m.toolUses.filter(u => u.tool === 'AskUserQuestion' && u.isError !== true))
    .flatMap(askedOf)
    .slice(-ASKED_LIMIT)

async function sourcesOfUse($: EngineInterface, use: ToolUseSummary): Promise<Source[]> {
  const path = str(use.input.file_path) || str(use.input.notebook_path)
  const written = writtenTextOf(use)
  if (written !== '') {
    const text = DOC_EXTENSIONS.test(path) ? docOf(written) : markerLinesOf(written)

    return text === '' ? [] : [{ where: `file ${path}`, text }]
  }
  if (use.tool !== 'Bash') return []
  const command = str(use.input.command)
  if (!PUBLISHING_COMMAND.test(command)) return []
  const files = await Promise.all(
    bodyFilesOf(command).map(async file => {
      try {
        return [{ where: `body file ${file}`, text: await $.fs.read(file) }]
      } catch {
        return [{ where: `body file ${file}`, text: '(could not be read)' }]
      }
    }),
  )

  return [{ where: 'command', text: command }, ...files.flat()]
}

const capped = (sources: Source[]): { sources: Source[]; isTruncated: boolean } => {
  let room = TOTAL_LIMIT
  let isTruncated = false
  const kept: Source[] = []
  for (const source of sources) {
    const limit = Math.min(SOURCE_LIMIT, room)
    if (limit <= 0) {
      isTruncated = true
      break
    }
    if (source.text.length > limit) isTruncated = true
    kept.push({ ...source, text: source.text.slice(0, limit) })
    room -= Math.min(source.text.length, limit)
  }

  return { sources: kept, isTruncated }
}

export async function collect(
  $: EngineInterface,
  messages: readonly SessionMessage[],
  lastReply: string,
): Promise<Turn> {
  const turn = turnOf(messages)
  const replies: Source[] = []
  const written: Source[] = []
  for (const m of turn) {
    if (m.role !== 'assistant') continue
    const prose = proseOf(m.text)
    if (prose !== '') replies.push({ where: 'reply', text: prose })
    for (const use of m.toolUses) {
      if (use.isError === true || use.tool === 'AskUserQuestion') continue
      written.push(...(await sourcesOfUse($, use)))
    }
  }
  const last = proseOf(lastReply)
  if (last !== '' && !replies.some(r => r.text === last)) replies.push({ where: 'reply', text: last })

  return { ...capped([...replies, ...written]), asked: askedInSession(messages) }
}
