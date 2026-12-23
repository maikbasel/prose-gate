import type { EngineInterface, Register } from 'claude-code'

const CLASSIFIER_MODEL = 'haiku'
const CLASSIFIER_TIMEOUT_MS = 20_000
const CLASSIFIER_MAX_TOKENS = 1024
const MAX_BLOCKS_PER_PROMPT = 2
const MIN_REPLY_CHARS = 40
const ASKED_QUESTION_LIMIT = 40

type LooseItem = { kind: 'unfinished' | 'question'; text: string }

const RULES = `You audit the final reply an AI coding agent wrote before ending its turn.

List every item in the reply that is either:
- "unfinished": work the reply admits is not done, skipped, deferred, left as a follow-up, a TODO, a known bug or failure it did not fix, or a "next step" for later.
- "question": a question or decision the reply puts to the user in prose, including offers such as "Should I ...?" or "Want me to ...?", and choices the user must make.

Leave an item out when any of these hold:
- It carries a tracker reference next to it: an issue or ticket id (for example #81, ABC-123, proj-1mt.12) or a link to an issue.
- It matches one of the questions already asked through the question dialog (listed below).
- It is a caveat about finished work that needs no action, a rhetorical question, or a quote of someone else's words.
- It describes what the user must do outside the agent's reach and the reply says so plainly (for example "run this command yourself").

Answer with JSON only, exactly this shape:
{"items":[{"kind":"unfinished","text":"<one short line>"}]}
An empty list means nothing is loose: {"items":[]}`

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'text'],
        properties: {
          kind: { type: 'string', enum: ['unfinished', 'question'] },
          text: { type: 'string' },
        },
      },
    },
  },
} as const

type Verdict =
  | { isChecked: true; items: LooseItem[] }
  | { isChecked: false; reason: string }

const isLooseItem = (value: unknown): value is LooseItem => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>

  return (
    (item.kind === 'unfinished' || item.kind === 'question') &&
    typeof item.text === 'string' &&
    item.text.trim().length > 0
  )
}

const parseItems = (text: string): LooseItem[] | undefined => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const items = (parsed as { items?: unknown }).items
    if (!Array.isArray(items)) return undefined

    return items.filter(isLooseItem)
  } catch {
    return undefined
  }
}

const classify = async (
  $: EngineInterface,
  reply: string,
  asked: readonly string[],
): Promise<Verdict> => {
  const askedBlock =
    asked.length === 0 ? '(none)' : asked.map(q => `- ${q}`).join('\n')
  const result = await $.model.complete({
    model: CLASSIFIER_MODEL,
    maxTokens: CLASSIFIER_MAX_TOKENS,
    timeoutMs: CLASSIFIER_TIMEOUT_MS,
    schema: SCHEMA,
    prompt: [
      { text: RULES, cache: true },
      {
        text: `Questions already asked through the question dialog:\n${askedBlock}\n\nThe reply:\n<reply>\n${reply}\n</reply>`,
      },
    ],
  })
  if (!result.isAnswered) return { isChecked: false, reason: result.reason }
  const items = parseItems(result.text)
  if (items === undefined) return { isChecked: false, reason: 'unreadable verdict' }

  return { isChecked: true, items }
}

export const blockReason = (items: readonly LooseItem[]): string => {
  const lines = items.map(i => `- [${i.kind}] ${i.text}`).join('\n')

  return `prose-gate: the reply leaves ${items.length} item(s) in prose that the user was never asked about:
${lines}

Ask the user about every item with the AskUserQuestion tool before ending the turn. For unfinished work offer: track it (create a ticket in this project's tracker and quote its id), do it now, or drop it. For a question, ask it directly. Do not end the turn with these items only in text.`
}

const questionsOf = (input: unknown): string[] => {
  if (typeof input !== 'object' || input === null) return []
  const questions = (input as { questions?: unknown }).questions
  if (!Array.isArray(questions)) return []

  return questions.flatMap(q =>
    typeof q === 'object' && q !== null && typeof (q as { question?: unknown }).question === 'string'
      ? [(q as { question: string }).question]
      : [],
  )
}

export const register: Register = on => {
  let asked: string[] = []
  let blocks = 0

  on('prompt.submit', ($, e, next) => {
    asked = []
    blocks = 0

    return next(e)
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && e.agentId === undefined) {
      asked = [...asked, ...questionsOf(e)].slice(-ASKED_QUESTION_LIMIT)
    }

    return ran
  })

  on('classic.Stop', async ($, e, next) => {
    const below = await next(e)
    if (below.block !== undefined) return below

    const reply = e.last_assistant_message?.trim() ?? ''
    if (reply.length < MIN_REPLY_CHARS || blocks >= MAX_BLOCKS_PER_PROMPT) return below

    const verdict = await classify($, reply, asked)
    if (!verdict.isChecked) {
      $.ui.toast(`prose-gate: reply not checked (${verdict.reason})`)

      return below
    }
    if (verdict.items.length === 0) return below

    blocks += 1
    $.ui.status(`prose-gate: ${verdict.items.length} loose item(s), asking`)

    return { ...below, block: blockReason(verdict.items) }
  }).catch(($, e, next) => {
    $.ui.toast('prose-gate: the check failed; reply not checked')

    return next(e)
  })
}
