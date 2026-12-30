---
"@flow-state-dev/app": minor
"@flow-state-dev/workstation": patch
---

With no password set, another account on your computer can no longer change the settings or keys of an app that `start` or the desktop app runs (FIX-3246). **Breaking:** if your app has its own page, give its `FlowProvider` `fetcher={withStartSecret()}` from `@flow-state-dev/app/react`, or its saves answer 401; a script sends the text of `.flow-state/data/<app>/start-secret` as the `x-fsd-start-secret` header. Open the app from the address `start` opens or prints: a page opened from an old bookmark shows the settings but can't save them.

Docs: build/app-from-a-folder.md
