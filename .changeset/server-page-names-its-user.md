---
"@flow-state-dev/node": patch
"@flow-state-dev/app": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/teammates": patch
---

A page served on a network host behind the sign-in now names its user (FIX-3245). `teammates serve`, the Docker image and `install.sh` showed "Can't reach the lab · 403" to everyone who signed in: `serve()` left out the whole `devtoolConfig` off loopback, so the page called as the DevTool's default user and the server refused each request.

`serve()` with `signIn` now writes `devtoolConfig.userId` into the page on any host. `bearerToken` still never leaves loopback, and a network host with no sign-in still writes neither. `createPageHtmlTransform` takes `signedIn`, for a host that renders its own index.
