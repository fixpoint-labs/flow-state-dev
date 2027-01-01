---
"@flow-state-dev/workstation": minor
"@flow-state-dev/app": minor
---

Plugin Manager can add a plugin that already exists, from its git address, and turn an installed one on. Ask it, and it puts a card in the conversation: *Show the change* fetches the plugin or reads its files and lists them, and *Approve and restart* adds it or turns it on by the hash shown. Nothing is fetched or changed before you press. A git plugin is added to the current folder, and only where the Plugins screen offers a git address too: a server on your own machine that serves you alone. A `.fsd-plugin` file is still added on the Plugins screen. `@flow-state-dev/app/host` exports `admittedRemote`, which judges a plugin's git address, and `usePluginChanges().stage` now resolves with the staged plugin's source. (FIX-3471)

Docs: `packages/workstation/README.md` (what Plugin Manager can do, and the card's two presses), `packages/app/README.md` (`admittedRemote`, what `stage` resolves with).
