---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

With no password set, another account on your computer can no longer change your app's settings or keys (FIX-3246). Open the app from the address `start` opens or prints, or from the desktop app: a page opened from an old bookmark still shows the settings but can't save them. A script that saves settings or keys over HTTP must send the text of `.flow-state/data/<app>/start-secret` as the `x-fsd-start-secret` header.
