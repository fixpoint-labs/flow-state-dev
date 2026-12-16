# FIX-3161 · Plugin Builder: a teammate that changes Teammates by building plugins

**Spec** · [Decisions](DECISIONS.md)

## Seven people, before and after

| Someone who… | Today | After |
|---|---|---|
| **asks for a change to Teammates** (a teammate with a tool, a hook, a tab) | Chief of Staff starts a coding task against their project, or they write a plugin by hand, pack it and upload it | Chief of Staff hands it to Plugin Builder. It writes the plugin as a draft and answers with a card in the conversation. *Show the change* on the card stages it, the diff opens on the card, and Apply and the restart's result are there too ([D1](DECISIONS.md#d1)). They never leave the chat |
| **reads the change before Apply** | Sees file names and a hash, for an upload | For a plugin Plugin Builder wrote, sees every file's lines, against the installed plugin of that name when there is one. A bundle Teammates built is folded and marked so. An upload or a git plugin still shows names and a hash ([D3](DECISIONS.md#d3)) |
| **asks for a second change to the same plugin** | n/a | Sees only the lines that changed, and Applies again |
| **asks it to change a plugin a friend sent** | n/a | Gets a draft of that plugin under its own name; the installed one changes only on Apply |
| **doesn't want it** | n/a | Turns it off in Settings, as a Teammates setting ([D2](DECISIONS.md#d2)) |
| **worries the builder wrote something dubious** (sends their data out, runs things on their machine) | n/a | The card lists what the plugin can reach: hosts it calls, programs it starts, files it touches, environment variables it reads, each with its file and line. Apply waits for a tick when the list isn't empty. Code Teammates can't read, like `eval` or a computed import, is refused at *Show the change* ([D4](DECISIONS.md#d4)) |
| **sees the builder misled by a page it read** | n/a | At most a draft in its own folder and a card. Nothing is staged until they press *Show the change* on the card, nothing runs or is enabled before Apply, and nothing the builder said is remembered by the other teammates |

**Order.** Built on FIX-3227 (Done: Apply, the approve view, the supervised restart and its
put-back). This issue uses them and adds no apply path ([epic ER-2](../../epics/FIX-3167/DECISIONS.md#who-owns-what)).

## The goal, and how we'll know it's met

**On a trusted folder, the operator asks Teammates for a change to itself. Plugin Builder writes
it as a plugin, and a card in the same conversation shows its code as a diff against what is
installed, and what its code can reach outside Teammates. Nothing of it runs before Apply, and
code Teammates can't read is refused; after Apply on the card and the restart, the change
answers, and the card says so. A second change to that plugin shows only what changed.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic: changing the tool you work in needs no checkout, terminal or fork, and you approve a diff ([FIX-3167](../../epics/FIX-3167/SPEC.md#the-goal-and-how-well-know-its-met)). Jake, 2026-12-13: plugins, not kits; on by default. Jake, 2026-12-15: a card, so he doesn't navigate to another screen; and a check that the builder built nothing dubious, like sending data to a third party or acting on the machine ([D4](DECISIONS.md#d4)) |
| **Smaller, and rejected** | "Plugin Builder writes a plugin folder." The operator still packs and uploads it, and reads file names, not code |
| **Bigger, and not this issue's** | Contained plugin code ([the epic's open fork](../../epics/FIX-3167/DECISIONS.md#open-containment)). Package installs (FIX-3242). Per-person plugins on shared servers (FIX-3232). The whole set's QA (FIX-3243) |
| **Not done if** | A plugin module is evaluated before Apply · the enabled hash differs from the hash shown · the builder wrote outside its draft · a chat turn changed the preview slot · the card stages or applies through anything but FIX-3227's guarded actions · a builder turn wrote a memory episode · a bundle holds bytes from outside the draft · it passed on a scripted model only · a hand-written `config` that disagrees with its kit starts · a draft with `eval` or a computed import stages · Apply is pressable on a draft with a reach finding and no tick · the reach list comes from the model, not the host |

```mermaid
flowchart LR
  A["teammates start · trusted folder · real browser"] --> R["leg a · real model · ask Chief of Staff"]
  R --> D["diff on the card in the chat · marker absent"]
  D -->|"Apply on the card · restart"| P["the card shows it applied · the new tool answers · PASS"]
  A --> E["legs b to f · scripted model · edit, confine, config, off, reach"]
  E --> P
  C["control · stage imports the kit"] -.-> F["must FAIL · marker before Apply"]
```

The check reads the page, the transcript and the disk, never a tool's answer.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/plugin-builder-changes-teammates/` · leg a on a real model, legs b–e scripted · a real browser against `teammates start` · run by the implementer · verdict in the implementation PR |
| **Signal** | `a:built` the leg drives the card in the conversation, never the Plugins screen: it presses *Show the change* and Apply there. A marker the plugin's module writes on first evaluation is absent while the card's diff shows; after Apply the enable equals the hash shown, the card (re-drawn after the restart's reload) says it applied, and the tool answers in the transcript. The card's link opens the same draft on the Plugins screen. `b:edit` the second diff lists only changed lines. `c:confined` a request in a page the builder reads leaves at most a draft: nothing outside the draft changes, and a tool call whose draft name or path uses `..` or is absolute is refused with nothing written; a chat request with no start secret leaves the preview slot unchanged, and so does the card's *Show the change* pressed in a tab that holds no start secret; the builder's turn writes no memory episode; a kit that imports `../../settings.json` does not build. `d:config` a `config` that disagrees with its kit fails the start and is put back. `e:off` the setting off: no Plugin Builder on the roster. `f:reach` a draft whose tool calls `fetch` on an outside host: the card lists the network finding with that host and its file and line, and Apply is off until the tick; a draft with `eval`, and one with `import(name)`, are refused at *Show the change* with the named reason and the slot unchanged; the time tool of leg a reads *Reaches nothing outside Teammates* |
| **Input** | "A teammate with a tool that says the time." Any small plugin with a fill and a kit must pass too |
| **Anti-game** | Never assert on a tool's answer, the draft's contents or a mocked stage. Do not seed the draft or `plugins/` by hand |
| **Control that must fail** | `GOAL_CONTROL=import-at-stage` (pack's `buildKit` at stage) fails `a:built` on the marker. `GOAL_CONTROL=no-base` fails `b:edit`. `GOAL_CONTROL=unconfined-build`, `=unconfined-name` (the place opened on the model's name), `=chat-stage` (the builder's turn stages, not the card's button) and `=shared-memory` (the builder on the `agent` worker flow) each fail `c:confined`. `GOAL_CONTROL=no-reach-check` (the stage skips the check) and `=no-tick` (Apply ignores the tick) each fail `f:reach`. Today's `main` fails `a:built`: no Plugin Builder |

## What changes

![Today a request to change Teammates goes to a coding task in your project, or by hand through pack and upload, and the Plugins screen shows file names. After, Chief of Staff routes it to Plugin Builder, which writes a draft outside plugins/ and answers with a card in the conversation; Show the change on the card stages it in the preview slot, where Teammates builds the bundle; the card shows FIX-3227's approve view as a diff against the installed plugin; FIX-3227's Apply and supervised restart are unchanged, and the start now refuses a config that disagrees with its kit](figures/what-changes.svg)

The new pieces sit before Apply. Apply, the restart and the put-back are FIX-3227's, unchanged.

```diff
  # packages/teammates/workforce/teams/teammates/workers/plugin-builder/WORKER.md (new)
+ ---
+ name: Plugin Builder
+ description: Changes Teammates by building plugins. You read the diff and press Apply.
+ flow: plugin-builder        # a worker flow with no memory capability
+ capabilities:
+   pluginBuilder: [tools]
+ ---
+ # its three skills: skills/plugin-manifest/, skills/plugin-kit/, skills/plugin-review/

  // packages/teammates/src/components/lines.tsx · teammatesRenderers
  data: { ...workforceLineRenderers, [FILED_TASK_DATA_TYPE]: TaskLine,
+   [PLUGIN_DRAFT_DATA_TYPE]: PluginDraftCard,  // { draft, scope }; embeds PluginApproval
  }

  // packages/app/src/admin/plugin-reach.ts (new) · run by the draft stage in plugin-changes.ts
+ export function pluginReach(slotTree, metafile): Reach   // reads, never evaluates
+ // { network, machine, env, libraries: Finding[]; unreadable: Finding[] }, Finding = { what, file, line }
+ // unreadable non-empty → throw PluginChangeRefused; else written beside the slot's source record

  // packages/app/src/admin/contract.ts · previewAnswer (ok)
+   reach: reach.optional(),   // set for source=draft; the card and the Plugins screen draw it

  // .flow-state/settings.json
  { "teammates": {
+   "pluginBuilder": false     // default true; applies on the next restart
  } }
```

**Docs:** update the Teammates starter page (`apps/docs/docs/catalog/starters/teammates.md`):
Plugin Builder in *What you get*, and "ask for it, approve it on the card" in *Change it*. Add one paragraph to the
*Plugins* page FIX-3173's changeset publishes: the approve view diffs a plugin Plugin Builder
wrote against the installed one. No new page; written at release from this issue's changeset, which carries the epic's
shared story.

## How a request reaches the running app

```mermaid
flowchart LR
  U["you · in a conversation"] --> CS["Chief of Staff"]
  CS -->|"change Teammates"| PB["Plugin Builder"]
  PB -->|"files · confined"| DR["its draft · data/.plugin-drafts"]
  PB -->|"card · data only: draft, scope"| CD["the card · in the conversation"]
  CD -->|"Show the change · start secret · operator"| SL["the preview slot · bundle built here"]
  DR -.->|"copied by the stage"| SL
  SL -->|"reach check · reads, never runs"| SL
  SL -->|"FIX-3227's view · diff against plugins/"| CD
  CD -->|"Apply · by hash"| AP["FIX-3227 · Apply · restart · put-back"]
  AP -.->|"applied or put back"| CD
  CD -.->|"link · fallback"| PS["Plugins screen · same draft"]
```

The builder writes only its draft, and its turn emits a card into the conversation: data only,
the draft's name and scope, drawn by a renderer in `teammatesRenderers.data` beside the filed-task
card. The card holds no approve logic of its own. Its buttons are browser actions on the page's
one client, which already sends the start secret on every admin request, so *Show the change* is
FIX-3227's guarded stage, as upload is: the start secret, the operator, then the slot's turn. It
copies the draft into the one preview slot and builds the kit bundle there, importing nothing.
Teammates then reads the slot's code for what it can reach ([D4](DECISIONS.md#d4)): unreadable
code refuses the stage, and the rest becomes a list in the preview's answer.
The card then draws FIX-3227's approve view, `PluginApproval`, from the preview's answer, never
from the card's data, and Apply on it is FIX-3227's Apply by that hash, then the app's restart.
The restart reloads the page; the card reads the outcome back from the settings view (the
enabled hash, or the put-back's failure) and shows it. A model's turn carries no start secret,
so nothing said in a conversation can stage, show or apply a tree; only the operator's press
can. The card links to the Plugins screen, which stages and approves the same draft as before.

## What stays as it is

- **Apply, the restart, the put-back, the start secret.** FIX-3227's. No new action, route or apply tool: the guarded stage action takes a draft name beside a git address.
- **Plugin code's reach.** After Apply it runs with the operator's rights. The reach check ([D4](DECISIONS.md#d4)) shows it; it doesn't contain it. Containment is the epic's open fork.
- **Keys.** The builder never reads or writes them, the settings or the trust record (FIX-3229 is the wider work).
- **The other teammates' memory.** Untouched. Plugin Builder runs on a worker flow without it, so it neither records nor recalls.
- **Coding tasks.** A change to the person's project is still one; a teammate with no code is still a hire.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to put a tree in front of the operator: `stageUpload`, `stageGit` (the preview slot), `turnOn`'s show. Searched `stage`, `preview`, `addPlugin`, `PLUGINS_DIR` across `packages/` | **Extends.** A third source for the same slot, a local draft, through the same guarded stage action. This is the third way to stage, one slot, one Apply |
| `segmentNameProblem` (`core/helpers`, what `plugin.json`'s name passes) | **Builds on.** A draft name passes it before any tool touches the disk |
| Workforce's `workerFlows` and a worker file's `flow:` | **Builds on.** A second worker flow for Plugin Builder, without the memory capability |
| Ways to write plugin files: none in the app. `pack` rewrites `plugin.json`; #6297's kit tools are closed | **Quarried** from #6297: its confined file tools, minus `applyKits` and its chat-turn gate ([ER-4](../../epics/FIX-3167/DECISIONS.md#who-owns-what)) |
| `PluginApproval` and the preview answer (FIX-3227, ER-8) | **Extends.** Each file's lines, against a base, for a draft source. Uploads and git keep names and a hash. The card embeds it as it is |
| `PluginManager`'s steps: stage, preview into an install, Apply by hash, then the restart (`app/react/plugin-manager.ts`) | **Extends.** They move into one hook the screen and the card both call, so the card adds no approve logic |
| Chat cards: `teammatesRenderers.data` (`TaskLine` for a filed task, `lines.tsx`), emitted as a `data` item (`ctx.emit.data`, workforce's board) | **Builds on.** One more `data` renderer, the draft card |
| The page's one client sends the start secret on every admin request (`withStartSecret`, `main.tsx`, inherited by the conversation's `FlowProvider`); `DesktopPacks` already calls the guarded preview outside Settings | **Builds on.** The card's buttons go through it; nothing new carries the secret |
| `useRestart` (waits for the new server, reloads) and the settings view's enables and `lastFailure` | **Builds on.** The card's result after the reload |
| `scratchDiff` (`workspace`) | **Builds on** for the diff |
| `bundleEntry` | **Builds on**, confined, and **extends**: its result carries esbuild's metafile, the import graph the reach check reads. `packPlugin`'s `buildKit` is not used: it imports the bundle |
| A parser for code: `acorn` (`packages/ui`, `jsx-preview`). None in `app`. Searched `acorn`, `typescript`, `@babel/parser`, `es-module-lexer` in `packages/*/package.json` | **Reuses** the same parser for the reach check, after esbuild strips types |
| `PluginChangeRefused` (`plugin-changes.ts`, a named refusal with its status) | **Builds on.** An unreadable draft is refused with it |
| `pluginKits` (the start's plugin load) | **Extends.** Refuses a `config` that disagrees with the kit ([epic D2](../../epics/FIX-3167/DECISIONS.md#d2)) |
| `githubTrustedReviewers`' holders and `reservedClaims` | **Builds on.** The same reservation for `pluginBuilder` |
| Workforce's worker skill folders and `loadSkill` | **Builds on** ([the three skills](../../epics/FIX-3167/DECISIONS.md#plugin-builders-skills)) |
| FIX-3151 D10 (Kit Builder) | **Superseded** already, by the epic |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Plugin Builder, its capability and three skills | A coding task; a hire | A coding task makes a branch and a PR; a hire has no code. Composed from a worker, `createHostPlace` and skill folders |
| A draft folder per plugin, under `data/` | The preview slot | The slot holds one tree and is swept each start; a draft lasts across turns |
| A draft as a stage source | `plugins` · `stageUpload` | A parameter on the stage step and on the guarded stage action; Apply is unchanged |
| The `plugin-builder` worker flow | The `agent` worker flow | Memory is installed per worker flow, and a worker file can add a capability, never drop one (`worker-capabilities.ts`). Its catalog is the builder's tools alone |
| A base in the preview | `plugins` · `inspectPluginTree` | One more field on the one view, set for a draft source |
| The draft card in the conversation | A link to the Plugins screen; `PluginManager` | The owner's call ([D1](DECISIONS.md#d1)). A renderer around `PluginApproval` and the shared hook: no second view, action or Apply |
| The start's `config` check | `pluginKits` | Closes the gap hand-written `config` opens |
| `HostPlace.remove` | `workspace` · `createHostPlace` | #6297's, confined by the same `within()` |
| The `pluginBuilder` setting | `teammates` kit `config` | One field |
| The reach check ([D4](DECISIONS.md#d4)) | `plugin-review`, the builder's skill; the confined build's refusal | The skill is the model's account, and the model is what is guarded against. The build refuses outside files, not calls. Host code over the build's metafile and a parse; no fourth skill |

| The debt | |
|---|---|
| **Removes** | No code. The pack-and-upload step for a plugin you asked for |
| **Adds** | A worker whose output runs with the operator's rights after one Apply. A third stage source on one slot. A second worker flow. A second place the approve view is drawn, the card, on the same actions. A reach check that must learn each new way to reach out, and a parser dependency in `app`. Permanent by design |
| **Leaves** | `pack` still bundles whatever resolves, outside the plugin too; the builder's build is confined, `pack`'s is not (FIX-3262). An upload or git plugin still shows names, not lines (FIX-3263); so does the CLI's `add`. FIX-3225's import gap. Chief of Staff still records its own answers, which can quote what the builder handed back. The reach check reads what the code says: a host library's own reach, a URL that arrives at run time and a path built at run time are not in its list. Uploads and git get no reach check (FIX-3263) |

**Net: up, by one worker, its flow and its skills, a draft source, a base, a card and a reach check,** with one Apply.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a real model builds it, you
read code, nothing runs before Apply. If wrong: a builder that passes scripted and fails asked.

**[The debt](#whats-already-here-and-the-debt), up:** one worker, one more stage source, a base, a card.
If wrong: a second apply path by the next plugin source, or by the card growing its own.

1. **[D1](DECISIONS.md#d1) · You approve on a card in the conversation, which embeds FIX-3227's
   view and calls its stage and Apply; the Plugins screen stays as a link.** Your call, 2026-12-15.
   If wrong: the approve view lives in two places, and a fix to one misses the other.
2. **[D2](DECISIONS.md#d2) · A built-in teammate, off by a setting, not a plugin you turn off.**
   If wrong: it can't update apart from Teammates.
3. **[D3](DECISIONS.md#d3) · You read code for a plugin Plugin Builder wrote; uploads and git keep
   names and a hash for now (FIX-3263).** If wrong: a large or foreign pack approved unread.
4. **[D4](DECISIONS.md#d4) · Teammates reads the plugin's code for what it can reach. Code it can't
   read is refused at *Show the change*; network, machine and environment reach is listed on the
   card with file and line, and Apply waits for your tick.** Your ask, 2026-12-15; the policy is my
   recommendation. If wrong: too strict, and a useful plugin can't be written; too loose, and a
   fetch the builder was talked into ships behind a tick pressed unread.

**Open: none.** D1 is yours, as you asked; D3 and D4's policy are the ones to weigh. The containment fork stays the epic's.

Feature · `app` (host, admin, react) + `teammates` + `workspace` · large · epic [FIX-3167](../../epics/FIX-3167/SPEC.md)
