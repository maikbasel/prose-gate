// Runs the classifier prompt against labelled cases with real Haiku and
// reports precision and recall of the block decision.
//
//   node eval/run.ts eval/cases.synthetic.jsonl [eval/cases.local.jsonl ...]
//
// Each line of a cases file:
//   {"id":"...","loose":true,"sources":[{"where":"reply","text":"..."}],"asked":[]}
// "loose": true means the gate must block this turn.

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { parseItems, RULES, SCHEMA, type LooseItem, type Source, sourcesBlock } from '../hooks/rules.ts'

type Case = { id: string; loose: boolean; sources: Source[]; asked?: string[]; note?: string }
type Outcome = { case: Case; items: LooseItem[] | undefined; error?: string }

const CONCURRENCY = 6
const MODEL = 'haiku'

const casesOf = (path: string): Case[] =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map((line, i) => {
      try {
        return JSON.parse(line) as Case
      } catch {
        throw new Error(`${path}:${i + 1} is not valid JSON`)
      }
    })

const ask = (prompt: string): Promise<{ text: string; error?: string }> =>
  new Promise(resolve => {
    const child = spawn(
      'claude',
      [
        '-p',
        '--model', MODEL,
        '--setting-sources', '',
        '--strict-mcp-config',
        '--tools', '',
        '--no-session-persistence',
        '--output-format', 'json',
        '--json-schema', JSON.stringify(SCHEMA),
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    )
    let out = ''
    let err = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('close', code => {
      if (code !== 0) return resolve({ text: '', error: `exit ${code}: ${err.slice(0, 200)}` })
      try {
        const reply = JSON.parse(out) as { structured_output?: unknown; result?: string }

        resolve({ text: reply.structured_output ? JSON.stringify(reply.structured_output) : (reply.result ?? '') })
      } catch {
        resolve({ text: '', error: 'unreadable claude -p output' })
      }
    })
    child.stdin.end(prompt)
  })

const run = async (c: Case): Promise<Outcome> => {
  const { text, error } = await ask(RULES + sourcesBlock(c.sources, c.asked ?? []))
  if (error !== undefined) return { case: c, items: undefined, error }
  const items = parseItems(text)

  return items === undefined ? { case: c, items, error: 'unreadable verdict' } : { case: c, items }
}

const pool = async <T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> => {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await work(items[i] as T)
      process.stderr.write('.')
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
  process.stderr.write('\n')

  return results
}

const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)}%`)

const report = (name: string, outcomes: Outcome[]) => {
  const scored = outcomes.filter(o => o.items !== undefined)
  const tp = scored.filter(o => o.case.loose && o.items!.length > 0)
  const fp = scored.filter(o => !o.case.loose && o.items!.length > 0)
  const fn = scored.filter(o => o.case.loose && o.items!.length === 0)
  const tn = scored.filter(o => !o.case.loose && o.items!.length === 0)
  const failed = outcomes.filter(o => o.items === undefined)

  console.log(`\n## ${name}: ${outcomes.length} cases`)
  console.log(`blocked correctly ${tp.length}, passed correctly ${tn.length}, wrong blocks ${fp.length}, missed ${fn.length}, failed ${failed.length}`)
  console.log(`precision ${pct(tp.length, tp.length + fp.length)}, recall ${pct(tp.length, tp.length + fn.length)}`)
  for (const o of fp) console.log(`- wrong block ${o.case.id}: ${o.items!.map(i => `[${i.kind}] ${i.text}`).join('; ')}`)
  for (const o of fn) console.log(`- missed ${o.case.id}${o.case.note ? `: ${o.case.note}` : ''}`)
  for (const o of failed) console.log(`- failed ${o.case.id}: ${o.error}`)

  return fp.length + fn.length + failed.length
}

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('usage: node eval/run.ts <cases.jsonl> [...]')
  process.exit(2)
}
let problems = 0
for (const file of files) {
  const cases = casesOf(file)
  problems += report(file, await pool(cases, CONCURRENCY, run))
}
process.exit(problems === 0 ? 0 : 1)
