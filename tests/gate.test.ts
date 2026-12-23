import type { ModelCompleteResult } from 'claude-code'
import { expect, test, type TestBody } from 'claude-code/testing'

const LOOSE_REPLY =
  'Done with the filter row. Follow-ups: the chip is cut off at 390px. Should I also fix the footer?'
const CLEAN_REPLY =
  'The filter row now wraps at 390px. All 465 tests pass and the chip is fully visible.'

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

type On = Parameters<TestBody>[1]

const engine = (on: On, model: (prompt: string) => ModelCompleteResult) => {
  const toasts: string[] = []
  on('classic.Stop', () => ({}))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('model.complete', (_, e) => ({ value: model(e.prompt) }))

  return { toasts }
}

const stop = (isActive: boolean, message: string) => ({
  stop_hook_active: isActive,
  last_assistant_message: message,
})

test('a reply with loose items is blocked with each item named', async ($, on) => {
  engine(on, () =>
    answer([
      { kind: 'unfinished', text: 'chip cut off at 390px' },
      { kind: 'question', text: 'fix the footer too?' },
    ]),
  )

  const result = await $.classic.Stop(stop(false, LOOSE_REPLY))

  expect(result.block).toContain('chip cut off at 390px')
  expect(result.block).toContain('AskUserQuestion')
})

test('a reply with nothing loose ends normally', async ($, on) => {
  engine(on, () => answer([]))

  const result = await $.classic.Stop(stop(false, CLEAN_REPLY))

  expect(result.block).toBeUndefined()
})

test('a failed check lets the reply end and says so', async ($, on) => {
  const { toasts } = engine(on, () => ({ isAnswered: false, reason: 'empty-reply', usage: NO_USAGE }))

  const result = await $.classic.Stop(stop(false, LOOSE_REPLY))

  expect(result.block).toBeUndefined()
  expect(toasts[0]).toContain('reply not checked')
})

test('the gate blocks at most twice per prompt', async ($, on) => {
  engine(on, () => answer([{ kind: 'question', text: 'fix the footer too?' }]))

  const first = await $.classic.Stop(stop(false, LOOSE_REPLY))
  const second = await $.classic.Stop(stop(true, LOOSE_REPLY))
  const third = await $.classic.Stop(stop(true, LOOSE_REPLY))

  expect(first.block).toBeDefined()
  expect(second.block).toBeDefined()
  expect(third.block).toBeUndefined()
})

test('questions asked through the dialog reach the classifier', async ($, on) => {
  const prompts: string[] = []
  engine(on, prompt => {
    prompts.push(prompt)

    return answer([])
  })
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ result: 'answered' }))

  await $.tool.call({
    tool: 'AskUserQuestion',
    questions: [{ question: 'Fix the footer too?', header: 'Footer', multiSelect: false, options: [] }],
  })
  await $.classic.Stop(stop(false, LOOSE_REPLY))

  expect(prompts[0]).toContain('- Fix the footer too?')
})
