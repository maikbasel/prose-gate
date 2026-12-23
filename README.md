# prose-gate

A Claude Code mod that keeps unfinished work, deferred work and open questions from getting lost in text the agent wrote.

When Claude is about to end a turn, a Stop hook gathers everything it wrote since your last prompt:

- every reply of the turn, with code blocks, blockquotes and tables removed
- Markdown files it wrote or edited (specs, plans, docs)
- `TODO`, `FIXME`, `HACK` and `XXX` lines in code it wrote
- `gh pr|issue create|edit|comment|review` and `git commit` commands, plus any `--body-file` / `-F` file they read

Haiku lists each item that is unfinished, deferred or a question put to you in prose. An item with a tracker id next to it (`#81`, `ABC-123`, `proj-1mt.12`) or a question already asked through the AskUserQuestion dialog does not count. If anything is left, the stop is blocked, a line in the transcript names the items, and Claude must ask you about each one with AskUserQuestion: track it, do it now, or drop it.

## When it stays out of the way

- Background tasks or scheduled wake-ups are pending: the session is paused, not done.
- Headless runs (`claude -p`, SDK), where nobody can answer a dialog.
- `PROSE_GATE=off` in the environment, or `/prose-gate off` for the session (`/prose-gate on`, `/prose-gate status`).
- After 2 blocks for the same prompt, so a misjudged turn cannot loop.
- When the check fails (API error, timeout, unreadable verdict): the turn ends and a toast says it was not checked.

Each check is one Haiku call, billed to the session.

## Install

```
/plugin marketplace add maikbasel/prose-gate
/plugin install prose-gate@prose-gate
```

## Develop

```
claude plugin validate .
claude plugin test .
node eval/run.ts eval/cases.synthetic.jsonl
```

`eval/run.ts` sends each labelled case to real Haiku through `claude -p` and reports precision and recall of the block decision. Cases from your own transcripts go in `eval/*.local.jsonl`, which git ignores.

Synthetic set, 42 cases: precision 100%, recall 100%. A private set of 68 real turns: precision 95.0%, recall 97.4%. One run each.
