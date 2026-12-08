---
"@flow-state-dev/harness-manager": patch
---

A task a user files from the board for a coder locked to a harness (as a hire locks it) now runs on that harness (FIX-3142), over the conversation's *Code with* pick and the kit's default. Before, the filing carried the default and was refused with `harness_locked`, so a hired coder on another harness could not be given work from the board. A task a model files is unchanged: the filler decides its harness, and a coder locked to another one still refuses it by name. A coder with no lock is unchanged too. The lock is the only thing that makes the assignment a pick.

Docs: the harness kit reference's run settings and worker `lock:` sections.
