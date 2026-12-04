---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workforce": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/core": patch
---

*Code with*: a user picks the coder and model for their conversation's coding work, and every coding task filed from it runs on that pick (FIX-2879).

- **`codeWith`, the harness kit's session field.** The harness kit fills workforce's `sessionFields` slot with `codeWith: { harness, model?, plan? }`, written by each of the user's turns (`written: "turn"`): send it as `client.send(sessionId, text, { fields: { codeWith: { harness: "codex", model: "gpt-6-luna" } } })`, or write it with `setSessionFields`. It stays on the conversation, so a reload, and a turn no user started, read it. The kit exports `CODE_WITH_FIELD`, `codeWithSchema` and the `CodeWith` type from `@flow-state-dev/harness-manager/kit`. `plan` is stored but not read yet.
- **Checked where it is written.** A harness the app didn't fill, a model its harness doesn't list (a variant's params included), or a `plan` that isn't a boolean refuses the whole request: neither the pick nor the message is stored. A harness's own `defaultModel` is taken without asking its list.
- **The run settings a coding task carries** now come from the pick. Filed from the user's conversation, a task carries its `codeWith`; filed from a task's or a delegate's session, it carries the current `codeWith` of the conversation that session's work traces to, not a copy taken when the session opened. With no pick, the server's default applies as before. A filing whose conversation can no longer be found (deleted, or made again under its id) is refused with `no_root`, and nothing is filed. Inside a coding run, a task still carries that run's settings. Below one (a task a coding run filed, directly or through tasks and plan steps that code nothing), it carries that run's settings too, `plan` included, whatever the conversation's pick: the run writes them on its session in the session field `codingRun`, which no request can set, and each task filed below it carries them. A filing below a run whose conversation can no longer be found is still refused with `no_root`. A filing from a workstream lead's or project coordinator's session still takes the default.
- **The harnesses flow's `models` view** answers one harness's model list and its own default model, for a picker: `client.view(harnessModelsViewRef(), { harness })` from `@flow-state-dev/harness-manager/browser`, `refresh: true` to read the list again. A harness whose list failed offers only its default. A harness the app didn't fill is refused.
- **The coordinator's context names the pick.** Under the readiness rows, the conversation's pick replaces the default coder's line, by the harness's label: coding work runs there, and a coder the user names in words is picked in *Code with*.
- **An action's input is parsed asynchronously** (engine), so a schema with an async check refuses the input before the user's line is stored.
- **`ctx.requestRuntime.startedAtMs`** (core): when the running request started, the same on each attempt and resume.

Docs: harness-manager README and its docs page (*Choosing the harness*: a user's pick reaches the task through `codeWith`; *Which harnesses can run here*: the `models` view), the workforce overview's *Serving it to your users* (`codeWith` as an example of a turn field)
