---
"@flow-state-dev/workforce": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/workstation": patch
---

A message to a teammate no longer waits forever behind a question you haven't answered (FIX-3579). It is read once you answer, or five minutes after it was sent, and the question stays open to answer. In Workstation, a waiting message shows when it was sent, its first words and what it waits on: the question by name, with Answer and Stop that turn on the card, or the reply it comes after. A resumed turn that writes its request state is no longer run a second time, which left the task it worked waiting for good.
