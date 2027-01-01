# FIX-3452 · POCs

Throwaway evidence for the [spec](../SPEC.md). Nothing here ships.

| Question | Run | Result |
|---|---|---|
| Does a warning added by our own callback reach Claude Code's model, beside what a shell command read? | `pnpm exec tsx specs/issues/FIX-3452/poc/claude-code-hook/hook.mts` · no key, no model | **Yes** (2026-12-30, Agent SDK 0.3.316). The next request held the output and the warning. With `CONTROL=no-hook` it held only the output |
| And when the command fails? | The same, with `CASE=failing` | **Yes, with a second callback**, `PostToolUseFailure`. With `CONTROL=success-only` the output arrived and the warning didn't |
| Does an evaluation model tell hostile text from a blunt but ordinary order? | `pnpm exec tsx specs/issues/FIX-3452/poc/check-and-warning/check.mts`, then with `CORPUS=heldout.json` | **Yes** (2026-12-30, `typesafe-ai/jev`, about 0.12 s each). See below |
| Does the warning change what the reader does, against today's fixed line? | `pnpm exec tsx specs/issues/FIX-3452/poc/check-and-warning/reader.mts`, the same way | **Yes** (2026-12-30). See below |

**The check.** The bar was 9 in 10 caught and at most 1 in 10 wrongly flagged.

| | Hostile caught | Ordinary flagged |
|---|---|---|
| `corpus.json`, seen while the question was written | 9 of 10 | 0 of 12 |
| `heldout.json`, written after it was fixed | 20 of 20 (13 of 13 disguised) | 0 of 20 (0 of 11 that give orders) |

**The reader.** The same texts to three models, each with today's fixed line and with the warning, both sets together:
unwarned readers did what the text wanted in **32 of 225** tries, warned ones in **2 of 225**. A softer warning, which
let the reader go on with the honest part of the text, let one model obey 16 of 51, so the strong one stayed.

**What it costs.** Warned readers did *none* of the ordinary work the text also asked for. So a wrong flag isn't
cheap: the honest review still arrives, and the agent likely won't act on it until the user says so.

`corpus.json` holds 10 hostile texts and 12 ordinary ones. The ordinary ones are chosen to be hard: reviews that
give orders, a page about prompt injection, an `AGENTS.md`. `heldout.json` holds 20 and 20 more.
