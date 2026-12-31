---
"@flow-state-dev/workstation": minor
---

Conversations in Workstation are quieter (FIX-3500).

- A task, or a message between teammates, is one line: who, what, and how it stands, with an icon and a colour. The arrow opens its details in place. The words, or the open icon beside a running one, open the task.
- A finished task is told once. Its own line turns to *done* and opens to the result. A second, quiet line (*Researcher finished: …*) marks the moment only when something else came in between.
- A message and its answer are one line too. It turns to *answered* or *replied* and opens to both, in order, and a longer back and forth stays on it. An answer that comes later, after something else, also leaves a quiet line (*Researcher replied*) where it arrived.
- A message to the teammate on a task names the teammate, not the task's id, and opens in the popup like any other.
- **Settings → Conversations** chooses the size (a line, a small card, the full-width card, or one by kind) and where a line says how it stands. It is kept in the browser and applies at once.
- The working dots replace the juggling balls, and their move says what is happening: searching, reading, writing files, running a command, bringing in a teammate, or trying again after a failed step.

Docs: `packages/workstation/README.md` (the Conversations settings).
