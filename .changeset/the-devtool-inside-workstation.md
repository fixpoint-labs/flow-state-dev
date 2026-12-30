---
"@flow-state-dev/workstation": patch
"@flow-state-dev/app": minor
"@flow-state-dev/devtool": patch
---

Workstation can show the DevTool (FIX-3449). Turn on *Show the DevTool* under Settings, Developer (`workstation.devtool`, or `WORKSTATION_DEVTOOL`), and restart: it has a tab of its own on the left, and `openPage("devtool", sessionId)` opens it on one session. Off by default. Its Resources and Suspensions views read everything the server holds, so they work only on a loopback server with no sign-in and no proxy.

An app's `start` hook can read `opened.local`, true on such a server. `fsdev dev --watch` serves another `.html` page at an app's root, as built pages do. `DevToolPanel` takes `defaultTheme`, the theme it opens in until the viewer picks one, and opens with a narrower detail column where the page is too narrow for the full one.
