---
"@flow-state-dev/workforce": minor
---

The agent flow's answer options are hooks, and memory needs no second half (FIX-3134).

- **Breaking: `afterAnswer` and `beforeAnswer` are removed**, and refused by name. Use `hooks: { answerCompleted: [block] }` and `hooks: { answerStarted: [block] }` on the agent options (`defineAgentWorkerFlow`, `workforce({ agent })`, `coordinator.agent`). They run where the old options ran: `answerStarted` before the answer, waited for, with the turn's input; `answerCompleted` after it, alongside, with the answer text, never failing a conversation turn, and failing a task attempt unless the task's result goes to the conversation. An app's own history summary goes on `hooks: { answerStarted: [earlier.fold] }`.
- **Memory is listed once.** `uses: [mem.capability.with({ ... })]` reads and records each answer; drop `afterAnswer: mem.captureFromItems`. `.with({ capture: false })` keeps memory read-only.
- **A worker file naming a preset that carries hooks** (memory's `capture`) is refused at the mint: the app turns it on or off where it lists the capability.

Docs: *Workforce* (the memory section: list memory once, no `afterAnswer`, "stays empty" no longer applies) and the Workforce reference's agent options (`hooks` in place of `afterAnswer` and `beforeAnswer`).
