---
"@flow-state-dev/core": minor
"@flow-state-dev/contracts": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/store-sqlite": minor
"@flow-state-dev/store-postgres": minor
"@flow-state-dev/orchestration": minor
"@flow-state-dev/memory": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workstation": minor
---

A comment, review or issue from someone the user hasn't listed as trusted can have the team read the project, file tasks, tell a teammate, ask the user and report progress, and nothing else (FIX-2686). Every other tool is off on the turn it wakes, web lookups and a plugin's tools included, by webhook or poll. The limit follows the work: a task it files, a teammate it tells, the turn that hears the task end, and a restart. The user's own reply is an ordinary turn, with every tool.

- **Coding tasks.** A task filed from such a turn for a worker whose tools nothing limits, such as a coding agent, waits for the user's yes, on an approval that shows the whole task. Such a turn can't message a coding agent.
- **Trusted reviewers.** On GitHub, a comment isn't limited when everyone who wrote or last edited it is on the trusted reviewers list. It arrives without the pull request's title, which someone else may have written. Hiring, firing and changing the list still wait for the user. A check result, or anything GitHub can't confirm, is limited.
- **Memory.** Nothing is remembered from a limited turn, then or on the user's next one.
- **Your own worker flows.** The limit comes with the shared worker tools (`workerTurnTools`). A flow whose model step doesn't use them runs no turn on such a message: it lands as a line in the conversation.

A provider passed to `defineSubscriptionServiceFlow` says whom the user trusts with the new `trusts(event, entry, ctx)`. Without it, everything it delivers is limited. `SubscriptionEvent` gains `words`, which names who wrote a text. The internal events provider trusts its own.

A generator's `disabledTools` also takes `{ except: [names] }`, which turns off every tool but those, and a mixin's preset can carry `disabledTools`.

A task filed on a turn a webhook started now runs. Before, it never did.

The `wakes` table of the SQLite and Postgres stores gains an `origin` column. A database made before this is refused at start, naming the column: start with a new one.

Docs: the *Outside text* page (what a turn woken by outside text can do), the generator page (`disabledTools`' `except`), `packages/workforce/README.md` (`trusts`, the short list of tools), `packages/memory/README.md` (turns it leaves out).
