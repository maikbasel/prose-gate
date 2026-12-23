import type { ModelCompleteResult, SessionMessage, ToolUseSummary } from 'claude-code'
import { expect, test, type TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]

const NO_USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
}

const answer = (items: unknown[]): ModelCompleteResult => ({
  isAnswered: true,
  text: JSON.stringify({ items }),
  model: 'claude-haiku-5-5',
  usage: NO_USAGE,
})

const LOOSE = [{ kind: 'unfinished', text: 'chip cut off at 390px', where: 'PR body' }]

let nextId = 0
const use = (tool: string, input: Record<string, unknown>, isError?: true): ToolUseSummary => ({
  tool_use_id: `toolu_${++nextId}`,
  tool,
  input,
  ...(isError ? { isError } : {}),
})
const prompt = (text: string): SessionMessage => ({ role: 'user', text, toolUses: [] })
const said = (text: string, ...toolUses: ToolUseSummary[]): SessionMessage => ({
  role: 'assistant',
  text,
  toolUses,
})
const results = (): SessionMessage => ({ role: 'user', text: '', toolUses: [], toolResults: [] })

type World = {
  messages?: SessionMessage[]
  env?: Record<string, string>
  files?: Record<string, string>
  verdict?: (prompt: string) => ModelCompleteResult
}

const world = (on: On, w: World = {}) => {
  const prompts: string[] = []
  const logs: string[] = []
  const toasts: string[] = []
  on('classic.Stop', () => ({}))
  on('session.messages', () => ({ value: w.messages ?? [] }))
  on('env.get', (_, e) => ({ value: w.env?.[e.name] }))
  on('fs.read', (_, e) => {
    const path = String(e.path)
    const name = Object.keys(w.files ?? {}).find(k => path === k || path.endsWith(`/${k}`))
    const text = name === undefined ? undefined : w.files?.[name]

    return text === undefined ? { deny: 'ENOENT' } : { value: text }
  })
  on('ui.log', (_, e) => {
    logs.push(String(e.text))

    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)

    return { value: (w.verdict ?? (() => answer([])))(e.prompt) }
  })

  return { prompts, logs, toasts }
}

const run = (args: string) => ({
  command: 'prose-gate',
  args,
  origin: {},
  presentation: { isFullscreen: false },
}) as unknown as Parameters<Parameters<TestBody>[0]['command']['run']>[0]

const stop = (extra: Record<string, unknown> = {}) => ({
  stop_hook_active: false,
  last_assistant_message: 'Done. Follow-ups: the chip is cut off at 390px.',
  ...extra,
})

test('every reply of the turn is checked, not only the last', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('fix the chip'),
      said('First pass done. Open question: should the footer wrap too?', use('Bash', { command: 'ls' })),
      results(),
      said('All tests pass.'),
    ],
  })

  await $.classic.Stop(stop({ last_assistant_message: 'All tests pass.' }))

  expect(prompts[0]).toContain('should the footer wrap too?')
})

test('messages before the latest prompt are not checked', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('old task'),
      said('Old follow-up: rename the enum, not done yet.'),
      prompt('new task'),
      said('New task finished, every test passes and nothing is left open.'),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).not.toContain('rename the enum')
})

test('markdown written this turn is checked', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('write the spec'),
      said(
        'Spec written.',
        use('Write', { file_path: 'docs/spec.md', content: '# Spec\n\n## Open questions\n- Which time zone wins?' }),
        use('Edit', { file_path: 'docs/plan.md', old_string: 'a', new_string: 'Deferred: retry logic' }),
      ),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).toContain('Which time zone wins?')
  expect(prompts[0]).toContain('docs/spec.md')
  expect(prompts[0]).toContain('Deferred: retry logic')
})

test('code written this turn is checked for marker comments only', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('fix it'),
      said(
        'Fixed and verified with the full suite.',
        use('Write', {
          file_path: 'src/a.ts',
          content: 'const secretSauce = 1\n// TODO: handle the empty list\nexport default secretSauce',
        }),
      ),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).toContain('TODO: handle the empty list')
  expect(prompts[0]).not.toContain('secretSauce')
})

test('a failed tool call is not checked', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('write it'),
      said(
        'Written and verified, nothing is left open in this change.',
        use('Write', { file_path: 'docs/x.md', content: 'Open question: which locale?' }, true),
      ),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).not.toContain('which locale?')
})

test('PR bodies, their body files and commit messages are checked', async ($, on) => {
  const { prompts } = world(on, {
    files: { 'pr.md': '## Follow-ups\n- chip cut off at 390px' },
    messages: [
      prompt('ship it'),
      said(
        'PR opened.',
        use('Bash', { command: 'gh pr create --title "x" --body-file pr.md' }),
        use('Bash', { command: "git commit -m 'feat: x\n\nLeft for later: dark mode'" }),
        use('Bash', { command: 'pnpm vitest run' }),
      ),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).toContain('chip cut off at 390px')
  expect(prompts[0]).toContain('Left for later: dark mode')
  expect(prompts[0]).not.toContain('pnpm vitest run')
})

test('questions asked through the dialog this turn reach the classifier', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('do it'),
      said('', use('AskUserQuestion', { questions: [{ question: 'Fix the footer too?' }] })),
      results(),
      said('Done. Should I fix the footer too?'),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).toContain('- Fix the footer too?')
})

test('questions answered in earlier turns of the session reach the classifier with their answer', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('first task'),
      said('', {
        ...use('AskUserQuestion', { questions: [{ question: 'Who runs the live check?' }] }),
        text: 'User answered: "Who runs the live check?"="You, next session"',
      }),
      prompt('second task'),
      said('Pushed. The live check stays with you for your next session.'),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).toContain('- Who runs the live check?')
  expect(prompts[0]).toContain('You, next session')
  expect(prompts[0]).not.toContain('first task')
})

test('code fences, blockquotes and tables are dropped from replies', async ($, on) => {
  const { prompts } = world(on, {
    messages: [
      prompt('explain'),
      said(
        'Here is the output, nothing is left open.\n```\nwhat now?\n```\n> Reviewer: should this be async?\n| a | b? |\n|---|---|\n| 1 | 2 |',
      ),
    ],
  })

  await $.classic.Stop(stop())

  expect(prompts[0]).not.toContain('what now?')
  expect(prompts[0]).not.toContain('should this be async?')
  expect(prompts[0]).not.toContain('| a | b? |')
})

test('loose items block the stop, name each item and show a line to the user', async ($, on) => {
  const { logs } = world(on, {
    messages: [prompt('go'), said('Done. Follow-ups: the chip is cut off at 390px.')],
    verdict: () => answer(LOOSE),
  })

  const result = await $.classic.Stop(stop())

  expect(result.block).toContain('chip cut off at 390px')
  expect(result.block).toContain('AskUserQuestion')
  expect(result.block).toContain('(Recommended)')
  expect(logs.join('\n')).toContain('chip cut off at 390px')
})

test('a turn with nothing loose ends normally', async ($, on) => {
  world(on, { messages: [prompt('go'), said('The row wraps at 390px and all 465 tests pass.')] })

  const result = await $.classic.Stop(stop())

  expect(result.block).toBeUndefined()
})

test('a failed check lets the stop through and says so', async ($, on) => {
  const { toasts } = world(on, {
    messages: [prompt('go'), said('Done. Follow-ups: the chip is cut off at 390px.')],
    verdict: () => ({ isAnswered: false, reason: 'empty-reply', usage: NO_USAGE }),
  })

  const result = await $.classic.Stop(stop())

  expect(result.block).toBeUndefined()
  expect(toasts[0]).toContain('not checked')
})

test('the gate blocks at most twice per prompt', async ($, on) => {
  world(on, {
    messages: [prompt('go'), said('Done. Follow-ups: the chip is cut off at 390px.')],
    verdict: () => answer(LOOSE),
  })

  const first = await $.classic.Stop(stop())
  const second = await $.classic.Stop(stop({ stop_hook_active: true }))
  const third = await $.classic.Stop(stop({ stop_hook_active: true }))

  expect(first.block).toBeDefined()
  expect(second.block).toBeDefined()
  expect(third.block).toBeUndefined()
})

test('background work lets the stop through unchecked', async ($, on) => {
  const { prompts } = world(on, {
    messages: [prompt('go'), said('Waiting on the build. Follow-ups: chip.')],
    verdict: () => answer(LOOSE),
  })

  const result = await $.classic.Stop(stop({ background_tasks: [{ id: 'b1' }] }))

  expect(result.block).toBeUndefined()
  expect(prompts).toHaveLength(0)
})

test('a scheduled wake-up lets the stop through unchecked', async ($, on) => {
  const { prompts } = world(on, {
    messages: [prompt('go'), said('Checking again later. Follow-ups: chip.')],
    verdict: () => answer(LOOSE),
  })

  const result = await $.classic.Stop(stop({ session_crons: [{ id: 'c1' }] }))

  expect(result.block).toBeUndefined()
  expect(prompts).toHaveLength(0)
})

test('headless runs are not checked', async ($, on) => {
  const { prompts } = world(on, {
    env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' },
    messages: [prompt('go'), said('Done. Follow-ups: the chip is cut off at 390px.')],
    verdict: () => answer(LOOSE),
  })

  const result = await $.classic.Stop(stop())

  expect(result.block).toBeUndefined()
  expect(prompts).toHaveLength(0)
})

test('PROSE_GATE=off turns the gate off', async ($, on) => {
  const { prompts } = world(on, {
    env: { PROSE_GATE: 'off' },
    messages: [prompt('go'), said('Done. Follow-ups: the chip is cut off at 390px.')],
    verdict: () => answer(LOOSE),
  })

  const result = await $.classic.Stop(stop())

  expect(result.block).toBeUndefined()
  expect(prompts).toHaveLength(0)
})

test('/prose-gate off and on switch the gate for the session', async ($, on) => {
  world(on, {
    messages: [prompt('go'), said('Done. Follow-ups: the chip is cut off at 390px.')],
    verdict: () => answer(LOOSE),
  })

  const off = await $.command.run(run('off'))
  const whileOff = await $.classic.Stop(stop())
  await $.command.run(run('on'))
  const whileOn = await $.classic.Stop(stop())

  expect(off.text).toContain('off')
  expect(whileOff.block).toBeUndefined()
  expect(whileOn.block).toBeDefined()
})
