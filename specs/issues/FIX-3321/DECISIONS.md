# FIX-3321 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3321 · builds in background tasks"] --> D1["D1 · Plugin Manager coordinates, Plugin Builder writes"]
  I --> D2["D2 · Plugin Manager reads, files and offers cards; only the writer writes"]
  I --> D3["D3 · one task per draft; a change is a follow-up"]
  I --> D4["D4 · each skill lives with the worker that uses it"]
  D1 -.->|"a self-task holds every tool: no fence"| X1["one worker filing self-tasks"]
  D1 -.->|"runs in the same request: the chat stays busy"| X2["a step for itself, session new"]
  D2 -.->|"its turn can still build in the chat; the card lands in the writer's session"| X3["both hold every tool"]
  D3 -.->|"two tasks writing one draft"| X4["a new task per ask"]
  I --> D5["D5 · both read Teammates' own code, read-only"]
  D4 -.->|"the same file in two places"| X5["copies in both folders"]
  D5 -.->|"every question about Teammates becomes a message"| X6["ask Researcher"]
  I --> D6["D6 · off and remove, only on the operator's Approve"]
  D6 -.->|"a model's turn changes what runs"| X7["a tool that turns off or removes"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Two workers by role: Plugin Manager coordinates, Plugin Builder writes

| | |
|---|---|
| **Instead of** | One worker that files `"self"` tasks for its builds (FIX-3302 D2, now in the stack beneath this one); or a step it files for itself with `session: "new"` |
| **Because** | Jake (12-18): "Plugin Manager coordinates, and also has tools for disabling or uninstalling plugins … Plugin Builder is the writer." A self-task runs with the worker's own tools, so one worker would hold both the draft writes and the change cards, and a build turn could offer to remove a plugin. Two workers keep that a fence rather than an instruction (D2). A step for itself, even in a new session, runs inside the same request, so the conversation stays busy until it ends. Two workers on one flow is how Chief of Staff and Coder already split asking from building: the board, the task session, the follow-up and the card under the task all work as they are |
| **Locks in** | `teammates.plugin-manager` and `teammates.plugin-builder` on the built-in team, both `flow: plugins`; the manager picks `plugins: [manage]` and declares `delegates: [teammates.plugin-builder]`; the builder picks `plugins: [build]` and takes tasks only. `teammates.pluginManager: false` takes both off the team. Before 1.0 and unreleased, the old ids, the `plugin-builder` flow and the `pluginBuilder` setting go with no alias |
| **What would change my mind** | A fence finer than the worker, such as tools per flow turn (conversation turn vs task turn): then one worker with self-tasks would do |

<a name="d2"></a>
## D2 · Plugin Manager reads, files and offers cards; only the writer writes

| | |
|---|---|
| **Instead of** | Both workers holding every drafts tool |
| **Because** | With the write tools, Plugin Manager's turn can still build in the conversation, which is the problem being fixed. A fence beats an instruction. The card is drawn where it was offered: offered by the writer, it would sit in the writer's task session, which no conversation draws when Plugin Manager was itself Chief of Staff's task |
| **Locks in** | The mixin's `tools` preset splits in two. `manage`: the read tools (`listPluginDrafts`, `readPluginDraftFile`, `listInstalledPlugins`, `listInstalledPluginFiles`, `readInstalledPluginFile`), `offerPluginDraft` and `offerPluginChange` (D6). `build`: the same read tools, `startPluginDraft`, `writePluginDraftFile`, `deletePluginDraftFile`. Plugin Manager picks `[manage]`; Plugin Builder picks `[build]`. The tools still refuse any worker whose file doesn't pick the mixin |

<a name="d3"></a>
## D3 · One task per draft; a change to a draft still building is a follow-up

| | |
|---|---|
| **Instead of** | A new task for every ask |
| **Because** | Two tasks writing one draft would each write files whole over the other's. A follow-up re-enters the build's session, which already holds what it wrote and why |
| **Locks in** | Plugin Manager lists its board before filing. A draft whose task has run (still running, or ended) gets a follow-up of that task (`followUpOf`), which runs in the same session after it; a task not yet started has its goal edited instead, since Workforce refuses a follow-up of an unrun task (`follow_up_of_unrun`). A new draft gets a new task. Different drafts build at once |

<a name="d4"></a>
## D4 · Each skill lives with the worker that uses it

| | |
|---|---|
| **Instead of** | The same skills in both folders, or a team-level skills folder |
| **Because** | A copy drifts; a team folder lists plugin skills to Chief of Staff, Researcher and Writer too |
| **Locks in** | `plugin-plan` in Plugin Manager's folder; `plugin-manifest`, `plugin-workers`, `plugin-kit`, `plugin-flow`, `plugin-ui`, `plugin-review` in Plugin Builder's. `plugin-plan` has the task's goal name the skills the writer should load |

<a name="d5"></a>
## D5 · Both read Teammates' own code and the packages it runs on, read-only

| | |
|---|---|
| **Instead of** | Asking Researcher, which reads the user's project and the web, not Teammates; or waiting for a codebase oracle |
| **Because** | Jake: "The plugin builder is also way too reliant on Researcher … It should be able to research the codebase on its own." What a skill leaves out (a slot's props, a block's options) is in the code Teammates runs on, which is on this machine. An oracle that maps the code can replace these reads later |
| **Locks in** | `globTeammatesSource`, `readTeammatesSource`, `grepTeammatesSource` in both presets: Workforce's three read tools (`sourceReadTools`, now exported from `@flow-state-dev/workforce`) over the folder Teammates' package sits in, `packages/` in a checkout or `node_modules/@flow-state-dev/` in an install, read by Workspace's new `readFolderSource` (`@flow-state-dev/workspace`; Teammates is adopter code and imports no `/internal` path). A link at that folder's top is read as its package; deeper links, hidden names and `node_modules` never are. Nothing writes. The instructions say to read the code rather than ask another teammate |

<a name="d6"></a>
## D6 · Plugin Manager adds a plugin, turns one on or off, or removes it only on the operator's Approve

> **Amended 2026-12-30 (FIX-3471).** Jake: Plugin Manager manages "adding, creating, modifying, and removing plugins". It could add none that already existed, and turning one on stayed on the Plugins screen. It now offers a card for both. The rule is unchanged: a model's turn changes nothing.

| | |
|---|---|
| **Instead of** | A tool that turns off or removes the plugin itself; or leaving it to the Plugins screen and the settings file |
| **Because** | Jake: "It would always require approval to do those things." An approval the model reports can be talked into; a press on a card, through the guarded admin action, can't. It is the draft card's rule: a model's turn stages, applies and removes nothing. The Plugins screen already makes both changes, so the card reuses its steps rather than adding a path |
| **Locks in** | `offerPluginChange({ plugin, scope, change: "on" \| "off" \| "remove" })` in the `manage` preset: it checks the plugin is installed in that scope, then emits a data item holding only those three values. The card reads them as untrusted, shows `PluginApproval` for that one change (a `PluginChange` of `off` or `remove`), and Approve runs `usePluginChanges` with the app's restart. `on`, and `offerPluginAdd({ git })`, which emits `{ change: "add", git }`, put code in the app, so their card is the draft card's: *Show the change* fetches or reads the tree through the guarded action, and Approve names the hash shown. The tool refuses an address that holds a credential. A git plugin lands in this folder, and only where the Plugins screen offers git too. A pack file is still picked on the Plugins screen |
