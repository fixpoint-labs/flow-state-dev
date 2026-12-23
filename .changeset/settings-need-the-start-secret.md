---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

With no password set, another account on your computer can no longer change your app's settings or keys (FIX-3246).

- **What changed.** Where `start` signs nobody in (it listens on this computer only, with no `<APP>_PASSWORD_HASH`), a settings save, clearing the last failed start, and a key write now need the start secret, as a restart and the plugin changes already do. Without it they answer 401 and change nothing. Reading the settings and the list of keys needs no secret.
- **On the page.** A page that wraps its fetch in `withStartSecret` sends the secret already, Teammates' included. Open the app from the address `start` opens or prints, or from the desktop app: a page opened from an old bookmark still shows the settings and can't save them.
- **Unchanged.** With a password set, or on a host that serves many people, the sign-in decides, as before. So does a host with no `resolvePrincipal` of its own.
- **For a script** that saves settings or keys over HTTP: send the text of `.flow-state/data/<app>/start-secret` as the `x-fsd-start-secret` header.
- `openAppFolder` and `appAdmin` take `signsIn`, whether the host signs callers in. `createAppCli`'s `start` sets it.
