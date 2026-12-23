---
"@flow-state-dev/core": minor
"@flow-state-dev/workforce": minor
---

Open a session with some of its worker's tools turned off (FIX-3370): `startSession(worker, { disabledTools: ["createTask", "hire"] })`, or `createSession({ state: { workerId, disabledTools: [...] } })`. The model isn't offered them in that session and a call to one is refused. The worker's other sessions keep them, and so do your app's own actions. The list is set when the session opens and can't change. The `agent` and `coordinator` flows follow it.

A generator takes a new `disabledTools: (input, ctx) => string[]`, which drops the named tools last, over its own `tools`, the ones mixins bring, `providerTools` and `search`. To offer the same on your own flow, declare `disabledTools` in its session state and return it there; a flow that doesn't ignores the state. A name that matches no tool turns nothing off and logs a warning.

Docs: the Workforce sessions page gains "Turn tools off for a session"; the generator page gains the setting.
