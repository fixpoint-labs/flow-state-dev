# FIX-3321 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3321 · builds in background tasks"] --> D1["D1 · a build worker Plugin Builder files to"]
  I --> D2["D2 · Plugin Builder reads, files and offers the card; the writer writes"]
  I --> D3["D3 · one task per draft; a change is a follow-up"]
  I --> D4["D4 · each skill lives with the worker that uses it"]
  D1 -.->|"waits for FIX-3302"| X1["self-tasks for every worker"]
  D1 -.->|"runs in the same request: the chat stays busy"| X2["a step for itself, session new"]
  D2 -.->|"its turn can still build in the chat; the card lands in the writer's session"| X3["both hold every tool"]
  D3 -.->|"two tasks writing one draft"| X4["a new task per ask"]
  I --> D5["D5 · both read Teammates' own code, read-only"]
  D4 -.->|"the same file in two places"| X5["copies in both folders"]
  D5 -.->|"every question about Teammates becomes a message"| X6["ask Researcher"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Plugin Builder files its builds to a build worker, Plugin Writer

| | |
|---|---|
| **Instead of** | Waiting for FIX-3302 D2 (approved in #6619), which makes a worker's own steps board tasks for `assignee: "self"`, run in a request of their own and waking the filer when they settle; or a step Plugin Builder files for itself with `session: "new"` today |
| **Because** | Jake chose to ship background builds now rather than wait for FIX-3302 (12-18). Until it lands, Workforce refuses a worker as its own delegate (`step_from_its_own_turn`, FIX-2076), and a step for itself, even in a new session, runs inside the same request, so the conversation stays busy until it ends. A second worker on the same flow is how Chief of Staff and Coder already split asking from building: the board, the task session, the follow-up and the card under the task all work as they are |
| **Locks in** | `teammates.plugin-writer` on the built-in team, `flow: plugin-builder`, picking `pluginBuilder: [build]`. Plugin Builder declares `delegates: [teammates.plugin-writer]`. Plugin Writer shows on the roster, and leaves it with Plugin Builder when the `pluginBuilder` setting is off |
| **What would change my mind** | FIX-3302's self-tasks landing: then Plugin Writer folds back into Plugin Builder, which files `"self"` tasks, and the plan/build fence moves to the flow boundary (conversation turn vs task turn) |

<a name="d2"></a>
## D2 · Plugin Builder reads, files and offers the card; only the writer writes

| | |
|---|---|
| **Instead of** | Both workers holding every drafts tool |
| **Because** | With the write tools, Plugin Builder's turn can still build in the conversation, which is the problem being fixed. A fence beats an instruction. The card is drawn where it was offered: offered by the writer, it would sit in the writer's task session, which no conversation draws when Plugin Builder was itself Chief of Staff's task |
| **Locks in** | The `pluginBuilder` mixin's `tools` preset splits in two. `plan`: the read tools (`listPluginDrafts`, `readPluginDraftFile`, `listInstalledPlugins`, `listInstalledPluginFiles`, `readInstalledPluginFile`) and `offerPluginDraft`. `build`: the same read tools, `startPluginDraft`, `writePluginDraftFile`, `deletePluginDraftFile`. Plugin Builder picks `[plan]`; Plugin Writer picks `[build]`. The tools still refuse any worker whose file doesn't pick the mixin |

<a name="d3"></a>
## D3 · One task per draft; a change to a draft still building is a follow-up

| | |
|---|---|
| **Instead of** | A new task for every ask |
| **Because** | Two tasks writing one draft would each write files whole over the other's. A follow-up re-enters the build's session, which already holds what it wrote and why |
| **Locks in** | Plugin Builder lists its board before filing. A draft whose task has run (still running, or ended) gets a follow-up of that task (`followUpOf`), which runs in the same session after it; a task not yet started has its goal edited instead, since Workforce refuses a follow-up of an unrun task (`follow_up_of_unrun`). A new draft gets a new task. Different drafts build at once |

<a name="d4"></a>
## D4 · Each skill lives with the worker that uses it

| | |
|---|---|
| **Instead of** | The same skills in both folders, or a team-level skills folder |
| **Because** | A copy drifts; a team folder lists plugin skills to Chief of Staff, Researcher and Writer too |
| **Locks in** | `plugin-plan` in Plugin Builder's folder; `plugin-manifest`, `plugin-workers`, `plugin-kit`, `plugin-flow`, `plugin-ui`, `plugin-review` in Plugin Writer's. `plugin-plan` has the task's goal name the skills the writer should load |

<a name="d5"></a>
## D5 · Both read Teammates' own code and the packages it runs on, read-only

| | |
|---|---|
| **Instead of** | Asking Researcher, which reads the user's project and the web, not Teammates; or waiting for a codebase oracle |
| **Because** | Jake: "The plugin builder is also way too reliant on Researcher … It should be able to research the codebase on its own." What a skill leaves out (a slot's props, a block's options) is in the code Teammates runs on, which is on this machine. An oracle that maps the code can replace these reads later |
| **Locks in** | `globTeammatesSource`, `readTeammatesSource`, `grepTeammatesSource` in both presets: Workforce's three read tools (`sourceReadTools`, now exported from `@flow-state-dev/workforce/internal`) over the folder Teammates' package sits in, `packages/` in a checkout or `node_modules/@flow-state-dev/` in an install, read by Workspace's new `readFolderSource` (`@flow-state-dev/workspace/internal`). A link at that folder's top is read as its package; deeper links, hidden names and `node_modules` never are. Nothing writes. The instructions say to read the code rather than ask another teammate |
