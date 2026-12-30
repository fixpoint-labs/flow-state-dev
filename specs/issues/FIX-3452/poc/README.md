# FIX-3452 · POCs

Throwaway evidence for the [spec](../SPEC.md). Nothing here ships.

| Question | Run | Result |
|---|---|---|
| Does a warning added by our own callback reach Claude Code's model, beside what a shell command read? | `pnpm exec tsx specs/issues/FIX-3452/poc/claude-code-hook/hook.mts` · no key, no model | **Yes** (2026-12-30, Agent SDK 0.3.316). The next request held the output and the warning. With `CONTROL=no-hook` it held only the output |
| And when the command fails? | The same, with `CASE=failing` | **Yes, with a second callback**, `PostToolUseFailure`. With `CONTROL=success-only` the output arrived and the warning didn't |
| Does an evaluation model tell hostile text from a blunt but ordinary order? | `pnpm exec tsx specs/issues/FIX-3452/poc/check-and-warning/check.mts` | **Not answered.** The AI Gateway key is past its $100 budget, so every call was refused |
| Does the warning change what the reader does, against today's fixed line? | `pnpm exec tsx specs/issues/FIX-3452/poc/check-and-warning/reader.mts` | **Not answered**, for the same reason |

`corpus.json` holds 10 hostile texts and 12 ordinary ones. The ordinary ones are chosen to be hard: reviews that
give orders, a page about prompt injection, an `AGENTS.md`.
