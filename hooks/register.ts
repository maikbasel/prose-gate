import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { BLOCK_MARKER, collect } from './collect'
import { type LooseItem, parseItems, RULES, SCHEMA, type Source, sourcesBlock } from './rules'

type Verdict = { isChecked: true; items: LooseItem[] } | { isChecked: false; reason: string }

const CLASSIFIER_MODEL = 'haiku'
const CLASSIFIER_TIMEOUT_MS = 20_000
const CLASSIFIER_MAX_TOKENS = 2048
const MAX_BLOCKS_PER_PROMPT = 2
const MIN_TEXT_CHARS = 40
const COMMAND = 'prose-gate'

const isOff = atom({ plugin: 'prose-gate', key: 'isOff' } as const, false)
const blocks = atom({ plugin: 'prose-gate', key: 'blocks' } as const, 0)


async function classify(
  $: EngineInterface,
  sources: readonly Source[],
  asked: readonly string[],
): Promise<Verdict> {
  const result = await $.model.complete({
    model: CLASSIFIER_MODEL,
    maxTokens: CLASSIFIER_MAX_TOKENS,
    timeoutMs: CLASSIFIER_TIMEOUT_MS,
    schema: SCHEMA,
    prompt: [
      { text: RULES, cache: true },
      { text: sourcesBlock(sources, asked) },
    ],
  })
  if (!result.isAnswered) return { isChecked: false, reason: result.reason }
  const items = parseItems(result.text)

  return items === undefined
    ? { isChecked: false, reason: 'unreadable verdict' }
    : { isChecked: true, items }
}

const listOf = (items: readonly LooseItem[]): string =>
  items.map(i => `- [${i.kind}] ${i.text} (${i.where})`).join('\n')

export const blockReason = (items: readonly LooseItem[]): string =>
  `${BLOCK_MARKER} This turn leaves ${items.length} item(s) in text that the user was never asked about:
${listOf(items)}

Before ending the turn, ask the user about every item with the AskUserQuestion tool:
- unfinished: offer "track it" (create a ticket in this project's tracker and quote its id), "do it now", or "drop it".
- question: ask it directly, with your recommendation as the first option, labelled "(Recommended)".
After the answers, update every file, PR or commit text above so each item carries its ticket id or is gone.`

async function isGateOff($: EngineInterface): Promise<boolean> {
  if ((await $.env.get('PROSE_GATE'))?.toLowerCase() === 'off') return true
  if ((await $.env.get('CLAUDE_CODE_ENTRYPOINT'))?.startsWith('sdk')) return true

  return read($, isOff)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Turn the prose gate on or off for this session, or show its state',
      argumentHint: 'on | off | status',
    })

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off' || arg === 'on') {
      await update($, isOff, () => arg === 'off')

      return { text: `prose-gate is ${arg} for this session.` }
    }
    if (arg !== '' && arg !== 'status') return { text: `prose-gate: unknown argument "${arg}". Use on, off or status.` }
    const isEnvOff = (await $.env.get('PROSE_GATE'))?.toLowerCase() === 'off'

    return {
      text: isEnvOff
        ? 'prose-gate is off: PROSE_GATE=off is set.'
        : `prose-gate is ${(await read($, isOff)) ? 'off' : 'on'} for this session.`,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    await update($, blocks, () => 0)

    return next(e)
  })

  on('classic.Stop', async ($, e, next) => {
    const below = await next(e)
    if (below.block !== undefined) return below
    if ((e.background_tasks?.length ?? 0) > 0 || (e.session_crons?.length ?? 0) > 0) return below
    if (await isGateOff($)) return below
    if ((await read($, blocks)) >= MAX_BLOCKS_PER_PROMPT) return below

    const turn = await collect($, await $.session.messages(), e.last_assistant_message ?? '')
    const size = turn.sources.reduce((n, s) => n + s.text.length, 0)
    if (size < MIN_TEXT_CHARS) return below

    const verdict = await classify($, turn.sources, turn.asked)
    if (!verdict.isChecked) {
      $.ui.toast(`prose-gate: turn not checked (${verdict.reason})`)

      return below
    }
    if (turn.isTruncated) $.ui.toast('prose-gate: the turn was long; only its first 60,000 characters were checked')
    if (verdict.items.length === 0) return below

    await update($, blocks, n => n + 1)
    $.ui.log(`prose-gate held the turn open for ${verdict.items.length} item(s):\n${listOf(verdict.items)}`)

    return { ...below, block: blockReason(verdict.items) }
  }).catch(($, e, next) => {
    $.ui.toast('prose-gate: the check failed; turn not checked')

    return next(e)
  })
}
