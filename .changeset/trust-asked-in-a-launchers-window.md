---
"@flow-state-dev/app": patch
---

`init` asks trust's question in the window of whatever launched it (FIX-3156). A process that starts `init` with an IPC channel and `FSDEV_LAUNCHER=ipc` gets `{ fsdevLauncher: { event: "ask", question, said } }`: the question, and the lines `init` wrote before it, so the person sees what they are trusting. It answers with `{ fsdevLauncherAnswer: "yes" }` (or anything else for no). A launcher that closes the channel instead has said no. `LauncherEvent` gains the `ask` variant. `confirmTrust` still grants, as on a terminal's yes. Without the variable nothing changes: with no terminal there is nobody to ask, and `--trust` still confirms on the command line.

Docs: the app kit's command-line page says a desktop launcher can put `init`'s trust question.
