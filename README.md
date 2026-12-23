# prose-gate

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Claude Code mod](https://img.shields.io/badge/Claude%20Code-mod-8A63D2.svg)](https://code.claude.com)

A Claude Code mod that keeps the turn open while unfinished work, deferred work or open questions sit only in text Claude wrote.

Claude often ends a turn with "Follow-ups: …", an "Open questions" section in a spec, or a PR body that says "left for later". Unless you read every line, those items get lost. prose-gate checks everything Claude wrote during the turn before it ends. Each loose item must then go to you through the AskUserQuestion dialog, where you choose to track it, do it now, or drop it.

## Contents

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [What counts as loose](#what-counts-as-loose)
- [When the gate stays out of the way](#when-the-gate-stays-out-of-the-way)
- [Cost and privacy](#cost-and-privacy)
- [Accuracy](#accuracy)
- [Limitations](#limitations)
- [Development](#development)
- [License](#license)

## How it works

1. Claude finishes a turn and Claude Code fires its Stop event.
2. prose-gate reads the session's messages since your last prompt and gathers:
   - every reply of the turn, with code blocks, blockquotes and tables removed
   - Markdown files written or edited (`.md`, `.mdx`, `.txt`, `.rst`, `.adoc`): specs, plans, docs
   - `TODO`, `FIXME`, `HACK` and `XXX` lines in code that was written
   - `gh pr|issue create|edit|comment|review` and `git commit` commands, plus any `--body-file` or `-F` file they name
   - questions you answered through AskUserQuestion anywhere in the session, with your answers
3. Haiku lists every unfinished item, deferred item and open question.
4. If the list is empty, the turn ends. Otherwise the stop is blocked, a line in the transcript names each item, and Claude is told to ask you about each one with AskUserQuestion.

## Requirements

- Claude Code with hooks-module (mod) support. Tested with 2.1.357.
- Access to the `haiku` model alias on your account.

## Installation

```
/plugin marketplace add maikbasel/prose-gate
/plugin install prose-gate@prose-gate
```

Restart Claude Code to load it.

## Usage

prose-gate needs no setup. It runs at the end of every turn in every project.

| Control | Effect |
|---|---|
| `/prose-gate off` | Turns the gate off for this session |
| `/prose-gate on` | Turns it back on |
| `/prose-gate status` | Shows whether it is on |
| `PROSE_GATE=off` | Environment variable; turns it off everywhere it is set |

## What counts as loose

| Kind | Examples |
|---|---|
| Unfinished | "not done yet", "skipped", a failing test left uninvestigated, uncommitted changes, "next step: …" |
| Deferred | "follow-up", "later", "v2", "out of scope for now", "postponed", a `TODO` comment, "I'll file a ticket" |
| Question | "Should I …?", "Want me to …?", "Which one?", an "Open questions" section in a spec |

Never counted:

- An item with a tracker id in the same sentence or bullet: `#81`, `ABC-123`, `proj-1mt.12`, or an issue link.
- An item you already decided through AskUserQuestion earlier in the session.
- Plain instructions for a step only you can do, such as a command to run.
- Caveats on finished work, rhetorical questions, and quoted words of other people.
- CI checks still running on a pushed PR.

## When the gate stays out of the way

- Background tasks or scheduled wake-ups are pending, so the session is paused and not finished.
- The session is headless (`claude -p`, Agent SDK), so nobody can answer a dialog.
- The gate already blocked twice for the same prompt. That stops a misjudged turn from looping.
- The text of the turn is under 40 characters.
- The check fails (API error, 20 s timeout, unreadable answer). The turn ends and a toast says it was not checked.

## Cost and privacy

- Each check is one Haiku call, billed to your Claude Code session like any other request.
- The text goes to the same API your session already calls, with your session's own credentials. prose-gate sends it nowhere else and stores nothing outside the session.
- A turn is checked up to 60,000 characters. A toast says when a long turn was cut.

## Accuracy

`eval/run.ts` sends labelled cases to real Haiku and measures the block decision.

| Case set | Cases | Precision | Recall |
|---|---|---|---|
| Synthetic (`eval/cases.synthetic.jsonl`) | 44 | 100% | 100% |
| Real turns from the author's sessions (kept private) | 68 | 95.0% | 97.4% |

Each figure comes from one run per case, so expect some spread between runs.

## Limitations

- Subagent turns are not checked; only the main conversation is.
- A `--body-file` path is read relative to the session's working directory. A file outside it shows as "could not be read".
- Haiku can misjudge a turn. The 2-block cap keeps a wrong block from repeating.
- Mods are a Claude Code feature that can change between releases.

## Development

```
claude plugin validate .            # manifest, module and types
claude plugin test .                # unit tests in tests/
node eval/run.ts eval/cases.synthetic.jsonl
```

To load a working copy in a session without installing it:

```
claude --plugin-dir /path/to/prose-gate
```

| Path | Contents |
|---|---|
| `hooks/register.ts` | Stop, prompt, command and session hooks |
| `hooks/collect.ts` | Gathers the turn's text from the session |
| `hooks/rules.ts` | Classifier prompt and schema, shared with the eval |
| `tests/` | Unit tests against the engine's test kit |
| `eval/` | Eval runner and synthetic cases; `*.local.jsonl` is gitignored for private cases |

Issues and pull requests are welcome. A change to `hooks/rules.ts` should come with an eval run in the pull request.

## License

[MIT](LICENSE) © 2026 Maik Basel
