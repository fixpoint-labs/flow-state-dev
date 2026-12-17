# FIX-3321 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3321 · builds in background tasks"] --> D1["D1 · a build worker Plugin Builder files to"]
  I --> D2["D2 · Plugin Builder reads, files and offers the card; the writer writes"]
  I --> D3["D3 · one task per draft; a change is a follow-up"]
  I --> D4["D4 · each skill lives with the worker that uses it"]
  D1 -.->|"lifts a locked rule for every worker"| X1["any worker files tasks for itself"]
  D1 -.->|"runs in the same request: the chat stays busy"| X2["a step for itself, session new"]
  D2 -.->|"its turn can still build in the chat; the card lands in the writer's session"| X3["both hold every tool"]
  D3 -.->|"two tasks writing one draft"| X4["a new task per ask"]
  D4 -.->|"the same file in two places"| X5["copies in both folders"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Plugin Builder files its builds to a build worker, Plugin Writer

| | |
|---|---|
| **Instead of** | Letting a worker file a background task for itself (a Workforce change); or a step Plugin Builder files for itself with `session: "new"` |
| **Because** | Workforce refuses a worker as its own delegate (`step_from_its_own_turn`, FIX-2076), and a step for itself, even in a new session, runs inside the same request, so the conversation stays busy until it ends. A second worker on the same flow is how Chief of Staff and Coder already split asking from building: the board, the task session, the follow-up and the card under the task all work as they are |
| **Locks in** | `teammates.plugin-writer` on the built-in team, `flow: plugin-builder`, picking `pluginBuilder: [build]`. Plugin Builder declares `delegates: [teammates.plugin-writer]`. Plugin Writer shows on the roster, and leaves it with Plugin Builder when the `pluginBuilder` setting is off |
| **What would change my mind** | Jake wanting self-tasks for every worker; then this becomes D1 of that Workforce issue and Plugin Writer folds back into Plugin Builder |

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
