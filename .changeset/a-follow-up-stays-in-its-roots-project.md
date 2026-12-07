---
"@flow-state-dev/workforce": patch
---

A follow-up stays in the project its root task was filed into (FIX-3099).

- **A root task filed from a conversation with no project, naming one in `input.project`, now carries that project on its row**, as a task filed from a project's conversation carries the conversation's. Its run, and its task session, work in that project, and the run still checks that its user may work there.
- **A follow-up of such a task keeps the root's project.** A follow-up whose `input.project` names a different project, even one the same user is a member of, runs in the root's project, and its row's `input.project` is rewritten to it. Before, the follow-up's run went to the project it named.

Docs: none needed; the project a follow-up works in is not documented per filing path.
