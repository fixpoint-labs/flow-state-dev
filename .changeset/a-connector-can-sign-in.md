---
"@flow-state-dev/tools": minor
"@flow-state-dev/workstation": minor
"@flow-state-dev/workspace": patch
---

A connector can sign in with the browser instead of a key (FIX-3545). `defineConnector({ signIn: true, server })` is for an outside service whose MCP server takes OAuth. Its plugin's panel on the Plugins page has a *Sign in* button that opens the service's own page, and the tools appear once the user is back. Each user signs in for themselves, teammates then work in the service as that user, and *Sign out* forgets it. The sign-in renews by itself, is kept on the server, and is never shown to a model or a page.

For a connector's own screens, `serverOf(ctx)` is the service's client as the user asking. `server` stays as it was for a connector with a key. An MCP server's transport also takes an `authProvider` and a `fetch`.

Opened from another machine, Workstation needs its own web address for this: `address` in its settings, or `WORKSTATION_ADDRESS`, such as `https://team.example.com`. Another app says it with `connectors({ address })`. A sign-in comes back nowhere else. Signing in needs `@ai-sdk/mcp` 2.0.65 or later.

Docs: the connectors part of the plugins page (`signIn`), the Workstation page (signing in and out of a connector)
