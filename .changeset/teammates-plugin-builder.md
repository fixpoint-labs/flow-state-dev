---
"@flow-state-dev/teammates": minor
"@flow-state-dev/app": patch
---

Plugin Builder joins the built-in team: ask Teammates for a change to itself (a teammate with a tool, a hook, a sidebar or a sidebar section) and the team's lead hands it over (FIX-3161, the worker half).

- **It writes a draft, never a live plugin.** Plugin Builder writes a plugin's files under `.flow-state/data/.plugin-drafts/<name>/`, outside `plugins/` and git, and puts a card in the conversation holding the draft's name and scope. It stages, shows and applies nothing: *Show the change* and Apply on the card are the operator's.
- **You approve it on the card.** *Show the change* stages the draft and opens the diff on the card: every file's lines against the installed plugin of that name, and what its code can reach outside Teammates (hosts it calls, programs it starts, files it touches, environment variables it reads), each with its file and line. While that list isn't empty, Apply waits for a tick; a plugin that reaches nothing says *Reaches nothing outside Teammates*. Apply restarts Teammates, and the card then says whether the plugin runs or the start failed and put it back. The card shows up in the conversation you asked in, under the task the team's lead filed, and links to the same change on the Plugins screen, which shows the lines and the reach too.
- **What it can touch.** Only its drafts. A name or path that leaves the drafts folder, a hidden file, `kit/bundle.mjs` (Teammates builds it) and the settings, keys and trust files are refused with nothing written. Installed plugins are read as examples, never their hidden files. It can change any installed plugin in place, one imported from a pack or git included: the draft copies the plugin's files under its name, and nothing installed changes until you Apply. Applied, the plugin is recorded as Plugin Builder's, so a later import of the original replaces your changes.
- **No shared memory.** It runs on its own worker flow, `plugin-builder`, so its turns are not captured into the team's memory and recall none of it.
- **Trusted folders only.** On a folder nobody trusted its tools refuse and say why.
- **Off switch.** `teammates.pluginBuilder: false` in `.flow-state/settings.json` takes it off the team at the next restart. Only the built-in team may hold its tools: a folder or plugin worker that picks its mixin or runs on its flow stops the start, naming the file.
- **Three skills** ship with it: `plugin-manifest`, `plugin-kit` and `plugin-review`.
- `@flow-state-dev/app/host` exports `pluginDraftsDir` and `PLUGIN_DRAFT_SOURCE_PREFIX`, so an app writes drafts where the stage reads them.
- `@flow-state-dev/app/react` exports `usePluginChanges`, the Plugins screen's steps (stage a git address or a draft, preview into an install, Apply by hash, restart) for another place that approves a plugin. `PluginApproval` draws a draft's lines and reach and holds Approve until the reach is ticked, and it and `PluginManager` take `appName` for its wording.
