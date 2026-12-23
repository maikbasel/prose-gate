// Pure: no engine access. The hook and eval/run.ts both import it.

export type Source = { where: string; text: string }
export type Kind = 'unfinished' | 'question'
export type LooseItem = { kind: Kind; text: string; where: string }

export const RULES = `You audit what an AI coding agent wrote during one turn, right before the turn ends: its replies, the documents and code comments it wrote, and the PR, issue and commit text it published. The user reads only the final reply closely. Your job is to find what would otherwise get lost in that text.

List every item that is one of:
- "unfinished": work the text admits is not done, skipped, deferred, postponed, out of scope for now, a follow-up, a TODO, a "later" or "v2" item, a known bug or failing test left unfixed or uninvestigated, work said to happen later ("next", "once X passes", "I'll file a ticket"), or changes left uncommitted or unpushed. Deferred work counts wherever it is written: a reply, a spec's "Out of scope" or "Future work" section, a plan, a PR body or a commit message.
- "question": a question or decision put to the user in prose, including offers ("Should I ...?", "Want me to ...?", "I can do that"), choices the user must make, and "Open questions" sections in specs or plans.

Never list these:
- An item with a tracker reference in the same sentence or bullet: an issue or ticket id (#81, ABC-123, proj-1mt.12, app-os5, a bead id) or an issue link. "Tracked in X" or "stays open in X" counts.
- An item the user already decided through the question dialog in this session (listed below with the answers), or one the text says is already answered or agreed with the user.
- A caveat about finished work that needs no action, a rhetorical question the text answers itself, or someone else's quoted words.
- A step the user must do themselves, written as plain instructions (commands to run, settings to change), including "tell me when done".
- Facts about the user's own systems that the task did not cover, given as information.
- Checks that CI runs on a pushed PR, and work running in the background that the text says will report back.

"where" names the source as given: reply, the file path, command, or body file.
Answer with JSON only:
{"items":[{"kind":"unfinished","text":"<one short line>","where":"<source>"}]}
Nothing loose: {"items":[]}`

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'text', 'where'],
        properties: {
          kind: { type: 'string', enum: ['unfinished', 'question'] },
          text: { type: 'string' },
          where: { type: 'string' },
        },
      },
    },
  },
} as const


const isLooseItem = (value: unknown): value is LooseItem => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>

  return (
    (item.kind === 'unfinished' || item.kind === 'question') &&
    typeof item.text === 'string' &&
    item.text.trim() !== '' &&
    typeof item.where === 'string'
  )
}

export const parseItems = (text: string): LooseItem[] | undefined => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const items = (JSON.parse(text.slice(start, end + 1)) as { items?: unknown }).items

    return Array.isArray(items) ? items.filter(isLooseItem) : undefined
  } catch {
    return undefined
  }
}

const escapeAttr = (value: string): string => value.replace(/"/g, "'")

export const sourcesBlock = (sources: readonly Source[], asked: readonly string[]): string => {
  const askedBlock = asked.length === 0 ? '(none)' : asked.map(q => `- ${q}`).join('\n')
  const body = sources
    .map(s => `<source where="${escapeAttr(s.where)}">\n${s.text}\n</source>`)
    .join('\n\n')

  return `\n\nQuestions already asked through the question dialog in this session, with the user's answers:\n${askedBlock}\n\n${body}`
}
