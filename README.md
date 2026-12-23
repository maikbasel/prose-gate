# prose-gate

A Claude Code mod that stops unfinished work and open questions from ending up only in a reply's prose.

When Claude is about to end a turn, a Stop hook sends the final reply to Haiku. Haiku lists every item that is unfinished (skipped, deferred, a follow-up, a known failure) or a question put to the user in prose. Items with a tracker id next to them (`#81`, `ABC-123`, `proj-1mt.12`) and questions already asked through the AskUserQuestion dialog do not count. If anything is left, the stop is blocked and Claude is told to ask about each item with AskUserQuestion: track it, do it now, or drop it.

- Blocks at most twice per user prompt, so a misjudged reply cannot loop forever.
- Replies under 40 characters are not checked.
- When the check fails (API error, timeout, unreadable verdict) the reply ends normally and a toast says it was not checked.
- Each check is one Haiku call, billed to the session.

## Install

```
/plugin marketplace add maikbasel/prose-gate
/plugin install prose-gate@prose-gate
```

## Develop

```
claude plugin validate .
claude plugin test .
```
