---
"@flow-state-dev/node": patch
"@flow-state-dev/app": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/teammates": patch
---

Signing in to `teammates serve`, the Docker image or an `install.sh` server now opens the app, where it used to show "Can't reach the lab · 403" (FIX-3245).

`serve()` with `signIn` writes `devtoolConfig.userId` into the page on any host. `bearerToken` still never leaves loopback, and a network host with no sign-in still writes neither. A host that renders its own index passes `signedIn` to `createPageHtmlTransform`.
