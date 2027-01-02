---
"@flow-state-dev/workstation": minor
"@flow-state-dev/app": minor
"@flow-state-dev/contracts": minor
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/workforce": patch
"@flow-state-dev/devtool": patch
---

In every conversation in Workstation, an `@` now offers teammates and the things your plugins hold, such as notes (FIX-3580). Pick one, and its text goes to the teammate with your message, and the message keeps a link that opens it. ⌘K finds the same things by name. A plugin offers its items with the new `mentions` slot: a title, the page that opens one, and two views, one to find them and one to read one. Those views need a flow that holds only resources marked `userVisible`; otherwise Workstation turns the plugin off at its start and says why. `UseInConversation` from `@flow-state-dev/workstation/plugin-ui` puts *Use in a conversation* on an item's own page.

A message's file can carry a `source` (`FileSource`: `page`, `item`, `title`) that says which of an app's own items it was made from. The DevTool marks a session's resources that aren't `userVisible` as internal.

Docs: apps/docs/docs/catalog/starters/teammates-plugins.md lists the `mentions` slot and `UseInConversation`, with one example of the two views in a flow of their own.
