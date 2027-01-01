---
"@flow-state-dev/engine": minor
"@flow-state-dev/devtool": minor
---

The DevTool has a Coordination tab: how a session worked with others, request by request (FIX-3474). Each request is a band with a lane per worker. Opening one shows what it handed over, the messages it sent and got, and the results that came back, in order. It reads every session this one started, however many there are, and the user's message log where the flow lets a browser read it. What can't be tied to a request is shown as such.

A dispatched request's `metadata.dispatch.from` now also carries `requestId`, the request that sent it. Requests stored before this have none.

Docs: build/debug-a-run.md (a Coordination section: bands, lanes, the filters, opening the other session, and that it reads when opened, when the session moves on and on Refresh), reference/background-work.md (the `metadata.dispatch` table's `from` row: add `requestId`)
