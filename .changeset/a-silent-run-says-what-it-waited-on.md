---
"@flow-state-dev/harness-manager": patch
---

A coding run stopped for silence now says what it last said or did, in the task's error and in the next attempt's "Why the last attempt stopped": `No output from Claude Code for 20 mins; stopped. It last said: "Polling CI in the background…"`, or `Its last step: Running pnpm test.` after a command. A session turn stopped for silence ends the same way (FIX-3569).

When the manager follows the pull requests a run records (`onPullRequestRecorded`), the coding brief tells the run not to wait on CI: end its turn with GitHub's checks reported as pending, since a failing check comes back to the task as a message. `PromptRunContext` carries this as `followsPullRequests: true`, so a mode's own instructions can say the same.

Docs: the harness runs reference, where it gives the silence stop's words.
