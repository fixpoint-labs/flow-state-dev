# FIX-3161 · Decisions

[Spec](SPEC.md) · **Decisions**

Three calls are the sign-off. The epic already decided the rest (ER-1 to ER-4, ER-8, D2, the
three skills), and this spec does not re-decide it.

## The tree

```mermaid
flowchart TD
  I["FIX-3161"] --> D1["D1 · a card in the conversation · FIX-3227's view, stage and Apply"]
  D1 -.->|"rejected"| X1["a link to the Plugins screen · one more screen between asking and Apply"]
  I --> D2["D2 · a built-in teammate · off by a setting"]
  D2 -.->|"rejected"| X2["a plugin that ships enabled · a hash nobody approved"]
  I --> D3["D3 · code for the builder's plugins · uploads and git keep names"]
  D3 -.->|"rejected"| X3["code for every staged plugin · every source's preview rebuilt here"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · You approve on a card in the conversation, which embeds FIX-3227's view and actions

| | |
|---|---|
| **Chosen by** | The owner, 2026-12-15: *"I think it should provide a custom card so that I don't have to navigate to an additional screen"* |
| **Instead of** | The builder links you to the Plugins screen, and you stage and approve there (this spec's recommendation until 2026-12-15) |
| **What the link costs** | A screen change between asking and Apply: you leave the conversation for Settings, find the change, and come back to see whether it answers |
| **What the card costs** | The approve view is drawn in two places. It holds because the card hosts the same `PluginApproval` and calls the same guarded stage and Apply through one hook the Plugins screen also uses: one view, one Apply (ER-2, ER-8). The card approves its one install; batching other changes stays the screen's |
| **Locks in** | The builder's turn emits a card, data only: the draft's name and scope. *Show the change* on it is the guarded stage, sent by the page's client with the start secret; it replaces only a draft in the slot, and a pack waiting there is never replaced. The diff, Apply and the restart run on the card; after the restart's reload, the card reads the outcome (the enabled hash, or what was put back) from the settings view and shows it. The card links to the Plugins screen (`?plugins=preview`), which still stages and approves the same draft. No approve logic, action, route or apply tool is the card's own |

![D1 trade-off: a card in the conversation that embeds FIX-3227's approve view, chosen by the owner, beside a link to the Plugins screen; decided by the steps between asking and Apply](figures/d1-card-in-chat.svg)

It comes down to steps from asking: the card keeps you in the conversation, at the cost of a second host for the same view.

**What would change my mind:** the card needing approve logic of its own (its own batch, its own
restart handling). Then the screen, behind a link, should stay the one place.

<a name="d2"></a>
## D2 · Plugin Builder is a built-in teammate, on by default, off by a Teammates setting

| | |
|---|---|
| **Instead of** | A plugin that ships in `plugins/` enabled, turned off on the Plugins screen (the issue's first wording) |
| **Because** | A plugin is enabled by a hash the operator approved; one that ships enabled was approved by nobody. Its tools must be the built-in team's alone, as the reviewers' tool is: a folder or plugin worker that claims `pluginBuilder` is refused at start |
| **Locks in** | The off switch is `teammates.pluginBuilder` in Settings, not a row on the Plugins screen. The builder updates with Teammates, not apart from it |

![D2 trade-off: a built-in teammate off by a setting, chosen, beside a plugin that ships enabled; decided by who approved its hash](figures/d2-built-in.svg)

It comes down to the hash: a shipped plugin is enabled without anyone approving it.

**What would change my mind:** a need to update the builder between Teammates releases.

<a name="d3"></a>
## D3 · You read code for a plugin Plugin Builder wrote; uploads and git keep names and a hash

| | |
|---|---|
| **Instead of** | Every file's lines for every staged plugin, uploads, git and packs included |
| **Because** | The goal is asking Teammates to change itself, and ER-8 has this issue *add the base* to FIX-3227's view, not rebuild it. A line-level view for `source=draft` only, with the base and a host-built bundle folded and marked "built here", meets that goal. Code for every source widens the approve surface for uploads and git in the same issue as the worker: large view work, with no request behind it yet |
| **The case for the alternative** | One view and one fidelity (ER-8): an install is a diff with no base, an update a diff against the installed plugin. Today an operator approves an upload that runs with their rights having read only its names. That stays true until FIX-3263 |
| **Locks in** | Only a builder draft shows lines. Uploads, git and packs show names and a hash, as today. A bundle is marked "built here" only when the host built it. The view reads the base and lines through one path, so FIX-3263 widens a source, not the view |

![D3 trade-off: code for the builder's plugins with uploads and git keeping names, recommended, beside every file's lines for all sources; decided by this issue's size](figures/d3-read-code.svg)

It comes down to this issue's size: one diff source, not every source's preview rebuilt.

**What would change my mind:** large or foreign packs installed without anyone reading them. Then
read code for every source (FIX-3263), capping the text and keeping the counts.

## Decided, not asked

- **Apply is FIX-3227's, unchanged.** The epic's "Apply carries the staged folder" is met by
  staging the draft into the one slot; Apply still names the preview's hash. No new action, route
  or apply tool.
- **A draft is staged by the operator's press, on the guarded path, as an upload is.** The
  card's *Show the change* (or the Plugins screen's) calls the guarded stage action with
  `{ draft }` beside `{ git }`: `guardResolver` (the start secret, and the refusal on the
  development-default resolver), then the operator, then `pluginTurn`. The builder never stages,
  and its turn never calls the guarded flow. A model's turn carries no start secret, and the
  folder's chat accepts any local process as its user, so a stage from a turn would let one
  choose the tree the operator approves. The card's button is a browser action on the page's
  client, which sends the secret only when the tab was opened from the start's address.
- **The card is data, the view is the server's.** The card's item holds the draft's name and
  scope, nothing else. What it draws after *Show the change* (name, version, hash, files, lines,
  base) comes from the preview's answer, and Apply names that answer's hash. If the slot changed
  since (another stage), Apply's hash no longer matches and FIX-3227 refuses it; the card says
  to show the change again.
- **ER-1's convergence point is the stage.** Every path into the slot (upload, git, draft) and
  the base read only list, hash and diff files. The draft's bundle is built in the slot with
  `bundleEntry`, never `buildKit`. Nothing imports a staged module.
- **The build is confined.** Every import resolves inside the draft or to a host library; any
  other is refused by name. The build reads no `tsconfig`, `package.json` or esbuild options from
  the draft or above it. Else a kit could bundle the operator's files into a plugin that exports.
- **The start checks `config`.** `pluginKits` refuses a plugin whose `plugin.json` → `config`
  differs from its kit's `configSchema` as `pack` writes it. A refused start is put back (ER-3).
- **What the tools reach.** A draft per plugin, `.flow-state/data/.plugin-drafts/<name>/`. One
  `createHostPlace` opened on the fixed `.plugin-drafts` directory, never on a model-chosen path:
  the place makes its root and confines only below it. `<name>` passes `segmentNameProblem`
  first, and every tool path goes through the place's `within`, so `..` or an absolute name or
  path is refused before anything is written. The same check refuses a dotfile segment,
  `kit/bundle.mjs`, and the settings, keys and trust-record names. Installed plugins read as
  examples through a second place on the installed-plugins directory, read-only, with the same
  name check, so no secret reaches a reply. The builder edits in place only a plugin whose enable
  source is Plugin Builder; any other it copies under a new name. No shell, git, network or task.
- **Where it lands.** The folder scope; the person's own on a one-person install when they ask
  (epic). The draft records the scope, and the preview and Apply carry it.
- **No shared memory.** Plugin Builder is hired on its own worker flow, `plugin-builder`, which
  does not use the teammates' memory capability. On the `agent` flow every answer is captured
  into user-scoped episodes shared across the team's workers and recalled into their prompts,
  and a worker file cannot drop a capability its flow installs. A builder turn records nothing and
  recalls nothing.
- **Trusted folders only.** On an untrusted folder its tools refuse, and say why.
- **Chief of Staff** routes "change Teammates" to `teammates.plugin-builder`.
- **The skills.** Exactly the epic's three, held by a test. `plugin-kit` carries Teammates'
  slots as a reference; a test fails when the `teammates` kit gains a slot it does not name.
- **The draft's owner.** The folder; persisted under its `data/`, not in git; changed by the
  builder's tools; read by the stage. Nothing exists today.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Apply takes the draft folder directly | A second Apply input beside the slot. Staging gives the same one hash |
| The builder stages its draft from its turn | A model's turn carries no start secret, so another local account could choose the tree the operator approves. Staging is the operator's press on the card (or the screen), guarded, one click |
| Plugin Builder on the `agent` worker flow, its memory turned off in `WORKER.md` | A worker file adds capabilities, never removes one; its answers would land in every worker's recalled context |
| Check the plugin by running the start before Apply (#6297) | Evaluates code before Apply (ER-1). The supervised restart is the check |
| The builder reads the last failed start | Not asked for. The operator says what failed |
| Confine `pack`'s build too | Wider than this issue: FIX-3262 |

## Notes from review

Below the bar; inputs for the implementer, not instructions.

- **Lazy patch load** ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937413860)): "preview should follow FIX-3227's `RunChanges` lazy pattern (`MAX_PATCH_CHARS`, per-file load)—not eager full-file bodies in one action response—or large packs will dominate memory and leg `b:edit` can pass on truncated UI." Also from the review body: `b:edit` goal assertions on hunk structure, not truncated DOM text.
- **One stage-local-tree path** ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937413855)): "`stageUpload` / `stageGit` / draft should share one internal stage-local-tree path. [...] the risk is implementers adding a fourth preview folder or a builder-only Apply."
- **One primitive in `plugin-changes.ts`** ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937413837)): "Implementation should stay a single primitive in `plugin-changes.ts` (copy tree → slot → confined `bundleEntry`), not a parallel stage subsystem."
- **From the review body** ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#pullrequestreview-6360906494)): "extend `PluginApproval` + workspace `scratchDiff`/`countLines` with lazy patches and existing workspace caps—don't add a second diff UI or second Apply route." "skip esbuild when slot already matches draft hash." "optional collapse of `plugin-review` skill overlap with host-enforced rules."

## Analysis

2026-12-15 · watermark 2026-12-14 (the epic's last amendment) · **Right approach, with changes.**
Run inline (no sub-agent tool in this session).

1. **Reuse** — every Adds row extends a FIX-3227 or workforce piece; the stage source and base
   are parameters on existing steps. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — Figma plugins and VS Code extensions install from a reviewed package; WordPress
   edits a plugin in place, which D2 of the epic rules out.
3. **Other shapes** — a link to the Plugins screen, and an in-chat approve card (D1, the owner chose the card); the builder as a plugin (D2).
4. **New factors** — FIX-3227 built Apply over one slot, not a folder input; folded into
   *Decided, not asked*. The start's `config` check the epic locks in is not on `main`; folded.
5. **Necessity** — earns its place: it is the epic's substance.
6. **Ergonomics** — the operator learns no new screen and leaves no conversation: the card is the view they already know.
7. **Concerns** — the build followed imports out of the draft; folded as the confined build.

## How it got here

- **Draft** — a built-in worker that writes a draft, stages it into FIX-3227's slot and hands off
  to the Plugins screen, with a diff against the installed plugin and a confined build.
- **Review round 1** — D3 narrowed to line-level code for builder drafts only; uploads and git keep
  names and a hash, deferred to FIX-3263. Because ER-8 has this issue add the base, and code for
  every source bundled large view work with the worker
  ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937413820)).

- **Review round 2** (Cursor security review) — three folds. The drafts place opens on the fixed
  directory and every name and path is checked
  ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937509795)).
  The builder runs on a worker flow without memory
  ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937509804)).
  The Plugins screen stages a draft on the guarded path; the builder only writes and links
  ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6516#discussion_r4937509813)).
  D1's recommendation is unchanged; its wording now says you stage as well as approve there.
- **The owner (2026-12-15)** — D1 flipped: *"I think it should provide a custom card so that I
  don't have to navigate to an additional screen."* You approve on a card in the conversation.
  The card embeds FIX-3227's `PluginApproval` and calls its guarded stage and Apply through one
  hook the Plugins screen shares; the model's turn emits only the card's data and never stages.
  The page's client already sends the start secret on every admin request, so the card needs no
  new carrier. The Plugins screen stays as the link. Leg a now drives the card. Epic: a dated
  note that the approve view may be hosted in a chat card
  ([FIX-3167](../../epics/FIX-3167/DECISIONS.md#how-it-got-here)).

**Open: none.** The containment fork is the epic's.
