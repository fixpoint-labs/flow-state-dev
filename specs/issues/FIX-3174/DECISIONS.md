# FIX-3174 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner decided D0 (plugins). Three are this issue's to sign. The walk, the trust record
and the plugin enable are FIX-3171's, FIX-3165's and FIX-3173's; this spec adds one manifest field
to them and reopens none.

## The tree

```mermaid
flowchart TD
  I["FIX-3174"] --> D0["D0 · plugins, the owner's pick"]
  D0 -.->|"rejected · desktop users can't opt in"| X0["kits an app author compiles in"]
  I --> D1["D1 · a changed file turns the plugin off"]
  D1 -.->|"rejected · the ship gate refuses it"| X1["trust once, re-accepted"]
  I --> D2["D2 · claude-skills reads skills only"]
  D2 -.->|"rejected · dropping tools widens what an agent may do"| X2["subagents become workers"]
  I --> D3["D3 · AGENTS.md is an org reference"]
  D3 -.->|"rejected · a workforce concept, not these plugins'"| X3["a new org-wide instruction slot"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d0"></a>
## D0 · Plugins, not kits (the owner's pick, 2026-12-15)

**Record:** decided by the owner, who picked "Plugins (project spec)" on a decision card in the FIX-3174 project thread at 2026-12-15 19:27Z (the question raised on #6489): **(a) plugins**. The rejected alternative, **(b) kits** (`kits: [workforce(), agentsSkills()]`), lets only an app author turn them on at build time, adds a per-kit hash beside `plugins` in `trust.json`, and needs the project spec's PD-1 and its "never in the foundation, only through a plugin" rule amended. Plugins won because PD-1 says something that declares no points is a plugin, a Teammates desktop user can enable a plugin but can't edit app code, and the plugin enable already binds by hash with no second record.

**What (b) would have done that (a) can't:** read these folders in every folder an app opens with no per-folder enable, and ship without FIX-3227's Turn on.

**PD-1's "carries a kit in `kit/`" does not apply.** A `kit/` declares slots, hooks and conventions, never where the walk reads. So the working-root read is a `plugin.json` field the gate reads (`workingRoot`), and neither plugin carries a `kit/`. The foundation names `.agents/skills/`, `.claude/skills/`
and `AGENTS.md` only as the gate's allow-list of what `workingRoot` may read; it reads none of
them unless an enabled plugin names them.

<a name="d1"></a>
## D1 · A changed file turns the plugin off until someone enables it again

| | |
|---|---|
| **Instead of** | Trust once ([FIX-3166 A1](../../epics/FIX-3166/DECISIONS.md#decided-trust)), re-accepted by the owner for these folders: a skill a later pull changes loads on the next start without asking |
| **Because** | `.agents/` and `.claude/` change in most pulls, and agent tooling writes them. A skill is a prompt, so it steers what a worker does. The plugin enable already binds what was shown, checks it at load and fills from the hashed bytes; putting the named files under that hash adds no second mechanism |
| **Locks in** | A plugin's enable hash covers its own files and its `workingRoot` files. A mismatch is the gate's existing "its files changed since it was added" line, never an install failure. Enabling again is `add` with a yes on a terminal, or FIX-3227's Turn on, which re-shows the files and hash. **No path accepts a change without someone seeing it:** `add` with no terminal adds nothing (`plugin-commands.ts`), `init --trust` writes trust only and keeps enables as they are (`grantTrust`), and FIX-3227's actions need the operator's per-start secret. A script cannot re-bless a pull |

![D1: what binds a repo's .agents and .claude files. Bind under the plugin's enable hash, chosen, beside trust once. Decides it: whether a pulled change loads without asking. Price: a pull that touches a skill turns the plugin off until it is enabled again. Locks in one enable hash over the plugin's files and the files it names. Flips if the owner judges re-enabling after pulls too costly](figures/d1-bind-by-hash.svg)

It comes down to a pulled change: trust once loads it unseen; the hash stops it until someone sees it.

**What would change my mind:** the owner finds re-enabling after each pull costs more than the
risk. Then the honest answer is to re-accept trust once, in writing, not a weaker hash or a no-terminal accept.

<a name="d2"></a>
## D2 · `claude-skills` reads `.claude/skills/` only

| | |
|---|---|
| **Instead of** | Also reading `.claude/agents/*.md` as workers |
| **Because** | A Claude Code subagent names Claude Code's tools and model. `WORKER.md` refuses `tools:`. Dropping the key would give the worker the default tools, so a read-only subagent could gain more. A mapping is its own design |
| **Locks in** | No worker comes from `.claude/`. `.claude/agents/` is not named, so it is not a report line either. A later issue adds it with a tool mapping |

![D2: what the claude-skills plugin reads. Skills only, chosen, beside skills and subagents as workers. Decides it: a subagent's tool limit would be lost. Price: Claude Code users get no workers from .claude/agents. Locks in no worker from .claude. Flips if someone asks with a tool mapping](figures/d2-skills-only.svg)

It comes down to a subagent's tool list: as a worker it is lost, and the agent gains tools.

<a name="d3"></a>
## D3 · `AGENTS.md` reaches every worker as an org reference

| | |
|---|---|
| **Instead of** | A new org-wide instruction slot in workforce that every worker's prompt carries |
| **Because** | Workforce has no org-wide instruction today, and adding one is a workforce change any plugin would use. Coding harnesses already read `AGENTS.md` in their own checkout. A reference reaches every worker with no new concept |
| **Locks in** | One org reference, `AGENTS`, read on demand. References are keyed across roots already, so no roster change. If workforce later gains an org-wide instruction, the plugin fills that instead |

![D3: where AGENTS.md goes. An org reference, chosen, beside a new always-on instruction slot. Decides it: no new workforce concept. Price: a worker reads it only when it looks it up. Locks in one org reference. Flips if workforce gains org-wide instructions](figures/d3-org-reference.svg)

It comes down to the new concept: always-on needs a workforce slot; a reference needs none.

## Decided, not asked

- **Names: `agents-skills` and `claude-skills`** (the owner, on #6489: names must say what they
  support): folder, then what is read. `agents-skills` also reads `AGENTS.md`, the same
  convention's file. Valid either way D0 goes. No glossary term is coined or retired.
- **The convergence point is the plugin gate** (`pluginRoots` in `engine/folder/fill.ts`). It
  reads `plugin.json`'s `workingRoot` from the bytes it hashed, lists only those paths under
  the working root, reads each file once into the root's `contents` (as plugin files are), and
  the walk fills from those bytes. `add`, the gate and the put-back's `treeOutcome` all hash
  through one helper beside `readTree` (`engine/folder/tree.ts`), so a failed restart keeps
  these enables and `add` shows what the gate checks.
- **The digest.** For a plugin with no `workingRoot`, exactly today's `readTree` hash, so no
  enable changes. With one: the sha256 of the plugin folder's `hashFiles` digest and the
  `hashFiles` digest of the named working-root files, by their sorted paths from the working
  root. Recorded as `plugins.<name>.hash`, written only by `enablePlugin`. No new field, no
  third bind type beside `trustedOnlyHash` and the plugin enable.
- **Cap.** `PLUGIN_MAX_BYTES` (20 MB) over the plugin's files and the named ones together, as
  the gate caps plugins now. A larger `.agents/skills/` is refused by `add` and reported by the
  gate, naming the plugin.
- **Folder scope only.** A plugin with `workingRoot` is added to and enabled in the working
  root's `.flow-state/`, which must be trusted. A user-scope enable is one hash for every
  folder, so it would match one repo and refuse the rest; the gate reports one there. Once per
  repo, as trust is.
- <a name="allow-list"></a>**What `workingRoot` may name: an allow-list, enforced by the gate.**
  One rule in `pluginRoots` (`fill.ts`), which `add` shares: each target is `.agents/skills/`,
  a path under it, `.claude/skills/`, a path under it, or `AGENTS.md`. Anything else (no
  globs, no `..`, no `.flow-state/`, and so never `settings.json`, `settings.local.json`,
  `.env`, `.mcp.json` or hooks) refuses the whole plugin, naming the path, at `add` and at
  the gate. So no plugin's manifest, third-party included, can list, read, hash or serve a
  settings file (FIX-3229). The bound is the field's: a plugin carrying `kit/` code runs with
  Node's `fs` once enabled, as today, and its enable is its boundary. Each key is a path in
  the plugin's tree that its own files don't use.
- **Links are refused, never followed** ([FIX-3166 ER-5](../../epics/FIX-3166/DECISIONS.md#who-owns-what)),
  as the walk refuses them (`walk.ts`, `tree.ts`). Where `.claude/skills` is a link (this repo),
  `claude-skills` fails, naming the link and saying `agents-skills` reads `.agents/skills/`.
  Install only `agents-skills` here.
- <a name="library-skills"></a>**Library skills cross roots.** `assembleRoster` joins a worker's
  skills only from the root its `WORKER.md` came from (`roster.ts`), so today a plugin with
  skills and no workers reaches nobody. New rule: org skills from a plugin that hires no worker
  reach every worker in the app. A name that reaches one worker twice is refused, every copy
  named, as now, and that is intended: a library skill whose name matches one a worker
  already gets (from its org folder, or the other plugin) fails the start, naming both
  copies, never picking one silently. Turn one off or rename it. This is new only for an app
  with a skills-only plugin already enabled, whose skill reached no one; pre-1.0 it is refused
  by name, with no precedence rule (a second collision behaviour beside the one there is).
- **Both ship as packs**, filling workforce's existing slots. Amended in the implementation PR (the owner, 2026-12-22): they live in the top-level `plugins/`, one folder per plugin, the home of every first-party plugin, which a later Discover page lists. Not in `packages/workforce/plugins/`, and no npm package ships them.

## Considered and dropped

- **Hash each file, keep the unchanged ones loading.** Friendlier after a pull, but a second
  granularity beside the whole-tree enable. Dropped for one mechanism.
- **Extra `folder` scopes** (the epic's amendment). Refused by the walk, and every plugin would match there.
- **One plugin for both folders.** One enable, but turning `.claude/` off would turn `.agents/` off too.

## Open

D0, the owner's.

## Settled

No POC. Read on `main` at `c51f288c`: `fill.ts` (the gate, its cap, `contents`), `tree.ts`,
`trust.ts` (`enablePlugin`, `grantTrust`), `plugin-commands.ts`, `put-back.ts`, `roster.ts`.

## Analysis

2026-12-14 · watermark `c51f288c` · run inline (no sub-agent tool) · **right approach, at this
size, if D0 lands on plugins.** Reuses the plugin gate, enable, `add`, the put-back and
workforce's readers. Prior art: direnv binds `.envrc` by content and asks again after a change.
Concern: library skills is a workforce change any skills-only plugin feels.

## Notes from review

- Architect: kit vs plugin disagrees with the project spec. Now D0, drafted as plugins.
- Gitar: `init --trust` re-blessed a change with no prompt. Gone: no no-terminal path enables (D1).
- Greptile: skills joined by root missed other roots' workers. Library skills rule, goal covers three roots.
- Cursor: single read, cap, digest, record field, duplicate names. Each in *Decided, not asked*.
- Gitar (round 2): `workingRoot` could name any path, so a third-party manifest could serve
  `settings.local.json`. Now an [allow-list](#allow-list) in the one gate, `g:named-secret`.
- Gitar (round 2): "changes only skills that reach no one" was wrong; a library skill can
  collide. Kept the refusal as intended, naming both copies; claim fixed ([library skills](#library-skills)).
- For the implementer: a shape rule (any `skills/` folder or `.md` file) was weighed against the
  named allow-list and dropped: it admits files like `CLAUDE.local.md`. Widening the list is a
  one-line change for a later plugin that needs it.

## How it got here

- **Draft** — the owner's separate kits, read through a new root kind on FIX-3171's walk, bound
  by a per-kit hash confirmed by `init`; `.claude/agents/` cut and `AGENTS.md` made a reference.
- **Review round 1** — reworked to plugins per the project spec's PD-1, pending the owner (D0);
  renamed for what they read; the working-root read became a manifest field under the plugin's
  own enable hash; library skills added.
- **Review round 2** — `workingRoot` targets limited to an allow-list in the gate; the library
  skills collision stated as intended.
