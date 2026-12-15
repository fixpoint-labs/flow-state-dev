# FIX-3173 · Plugins: one folder layout with `plugin.json`, a bundled `kit/`, and pack, add and share

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **built a team of workers they want to give a friend** | Has no way to do it | Packs the folder into one archive, or pushes it to git. The friend adds it from either |
| **adds a plugin from a git URL** | n/a | Sees the tree, its file count and its hash, and allows it. That exact tree is enabled. Nothing ran before they allowed it |
| **edits a file inside an added plugin** | n/a | On the next start the plugin fills nothing. The report says "not enabled" and gives the `add` command that shows the change |
| **clones a repo with a plugin committed under `.flow-state/plugins/`** | n/a | Trusts the folder, then adds the plugin. `add` before trust fails and names `init`. A commit can never enable its own plugin |
| **adds a plugin built for another FSD version** | n/a | `add` refuses it and names the range and the version found |
| **passes `add` a hostile string such as `-oProxyCommand=…` or `ext::sh`** | n/a | Refused by its shape. No child process starts |

Teammates 1.0 waits on this child (FIX-3169 moves Teammates onto this layout), and so does Plugin
Builder (FIX-3167).

## The goal, and how we'll know it's met

**A plugin packed or pushed by one person is added by another from an archive or a git URL,
and what it fills appears in their app, with only the tree they allowed running.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's team "shares what they built", and Teammates' layout ([FIX-3166](../../epics/FIX-3166/SPEC.md#five-teams-before-and-after)) |
| **Smaller, and rejected** | "A `plugin.json` format and a folder layout." Nothing can be shared, and Teammates keeps #6284's copy-and-merge |
| **Bigger, and not this issue's** | A registry, discovery or versions (a non-goal). Plugin Builder (FIX-3167). npm installs for plugins |
| **Not done if** | `add` builds or runs plugin code · `add` fetches into an untrusted folder · a changed tree still fills · a commit can enable a plugin · a hostile string starts a process · `kit/` is bundled with React or zod inside · `assemble.ts` or `walkKit()` reaches `main` |

```mermaid
flowchart LR
  A["app A · pack a plugin"] --> Z["an archive"]
  A --> G["a local https git remote"]
  Z --> B["app B · add · allow"]
  G --> B
  B --> R["fsdev run · its fill is served"]
  R --> P["PASS"]
  H["hostile strings · a tampered tree · an untrusted folder"] --> F["refused · not enabled"]
  F --> P
  C["control · walk ignores the enable"] -.-> X["must FAIL · the tampered tree fills"]
```

The check reads what app B serves and its report, and whether a marker file the
hostile string would write exists.

| How we verify | |
|---|---|
| **Goal check** | `goals/plugins/pack-and-add/` · model n/a · run by the implementer at completion · verdict in the implementation PR. It calls the exported functions; the closure repeats it through the commands, as `createAppCli({ commands })` mounts them |
| **Signal** | `a:archive` and `b:git` app B's fixture kit serves the plugin's fill, and its bundled kit's flow answers. `c:hostile` each of `-o…`, `file://`, `ext::`, `http://` is refused and the marker file is absent. `d:tamper` after one byte changes, the plugin fills nothing and is listed "not enabled". `e:range` a plugin for another FSD version is refused, naming both. `f:bundle` the bundled kit imports React and zod from the host. `g:untrusted` `add` into a fixture repo's untrusted `.flow-state/` fails naming the folder and `init`; nothing is fetched, nothing lands in `plugins/`, and `trust.json` is unchanged |
| **Input** | A fixture plugin with a `notes/` fill of a fixture kit's `files` slot (FIX-3171), a block beside it, and a `kit/`. It needs no Workforce slot, so this check does not wait on FIX-3172; the closure adds a plugin's worker. Any plugin with a fill and a kit must pass too |
| **Anti-game** | Read what app B serves from its run, not from `add`'s return. The git leg runs against a real git server over https; only the public-address check is patched to admit it, never the shape checks |
| **Control that must fail** | `GOAL_CONTROL=ignore-enable` must fail `d:tamper`. `GOAL_CONTROL=no-remote-shape` must fail `c:hostile`. `GOAL_CONTROL=no-trust-check` must fail `g:untrusted`. Today's `main` must fail `a:archive` |

## What changes

![Today a Teammates kit draft has kit.json, a kits folder copied and merged at each start, and an install that records a file hash. After, a plugin is a folder with plugin.json, convention folders and a kit folder whose bundle is built at pack; add fetches to a temp folder, shows the tree and its hash, and on allow renames it into plugins and records the enable in the host user's record; the shared walk reads it in place](figures/what-changes.svg)

Left is #6284's draft. Right keeps its pack and its stage, hash, allow and rename; the
copy-and-merge and `kit.json` go.

**A plugin, as its author lays it out:**

```diff
+ release-notes/
+   plugin.json        { "name": "release-notes", "version": "1.2.0",
+                        "host": { "flow-state-dev": ">=0.7.0 <0.8.0" },
+                        "required": ["workforce/org/workers/notes/WORKER.md"],
+                        "config": { …JSON Schema, generated from the kit's configSchema… } }
+   workforce/org/workers/notes/WORKER.md      a fill of FIX-3172's workers slot
+   workforce/org/workers/notes/blocks/group.ts   code beside a convention: bundled too, never fsdev gen's
+   kit/index.ts                               optional; bundled at pack, with that code, to kit/bundle.mjs
```

**And as a friend adds it** (the `add` command, mounted through `createAppCli({ commands })`, calls these):

```diff
+ add("https://github.com/someone/release-notes.git")   // folder scope by default
+ add("./release-notes-1.2.0.fsd-plugin.tgz", { scope: "user" })
```

**Docs:** this child publishes the epic's shared story, "a kit declares slots, and a plugin is a
folder that fills them": a new *Plugins* page (layout, `plugin.json`, pack, add, share) at
release, from the changeset. In this PR: the glossary's *Plugin* entry, and
`docs/architecture/kits.md` gains the plugin layout.

## What stays as it is

- The walk, the gate and the report (FIX-3171). This child answers the gate's `plugin` question.
- The `hooks/` reader (FIX-3171's `slot.hooks`, [decided](../../epics/FIX-3166/DECISIONS.md#decided-hooks-reader)). A plugin's `hooks/` files fill hook points through it; this child adds no reader of its own.
- The UI build. A plugin's `ui/` fills are built by FIX-3165's UI slot build, as an app's are.
- Finding `.flow-state/`, the trust record and settings storage (FIX-3165).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| #6284's `manifest.ts`: `kitManifestSchema`, `kitNameSchema`, `versionProblem` | **Reused** for `plugin.json`'s schema, its name and its host range |
| #6284's `share.ts`: `packKit`, `inspectKitFile`, `installKitFile`, the 20 MB and 2,000-file limits, the import check | **Reused**. `installKitFile`'s stage, hash, allow and rename becomes the enable |
| #6284's `assemble.ts`, `walkKit()`, `kit.json`, `kits.lock.json` | **Not taken** ([FIX-3166 D4](../../epics/FIX-3166/DECISIONS.md#d4)). The walk primitive enumerates; the enable record replaces the lock |
| #6284's `release-notes` example and the starter team | **Moved** to this layout. Where Teammates ships its starter is FIX-3169's |
| `checkRemoteShape` (`workspace/src/remotes.ts`), `remoteCallConfig` (`workspace/src/host-git.ts`) | **Reused** for git remotes, narrowed to `https` and `ssh` ([ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| `fetchValidated`, `assertPublicHttpUrl` (`tools/src/_internal`) | **Not used**: `add` takes an archive file or a git remote, never an archive URL (owner, 2026-12-12, [recorded on #6394](https://github.com/fixpoint-labs/flow-state-dev/pull/6394#issuecomment-7662099979); ER-7 as amended) |
| FIX-3165's `bundleEntry`, `HOST_LIBRARIES`, `kitSettings` | **Consumed**: specced on main (`3f16e9d`, #6320); code lands with FIX-3165's children |
| FIX-3171's `treeHash` and gate | **Consumed**. `add` hashes with the walk's own function |
| FIX-3165's `~/.flow-state/trust.json` and its `./host` writer `enablePlugin(scopePath, name, hash)` (FIX-3176, merged in #6328 at `296060a`: [shape](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L28), [exports](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/SPEC.md#L126)) | **Consumed.** Its untrusted-folder throw is `add`'s write-time backstop ([D:89](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L89)); the rule is [Decided, not asked](DECISIONS.md#decided-not-asked). `add` records the enable there, under the scope's entry; no separate enables file ([D2](DECISIONS.md#d2)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `plugin.json` | #6284's `kit.json`; `package.json` | Composed from #6284's schema code. Not `package.json`: a plugin needs no package ([ER-6](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| `pack`, `add`, `share` | #6284's `share.ts` | Ported as functions in `src/host/plugins/`, exported from `./host`, and the commands this issue owns, mounted through `createAppCli({ commands })`: not a second CLI. The enable is FIX-3165's record, not #6284's `kits.lock.json` |
| `createAppCli({ commands })` and `createAppCli({ gitRepository })` | FIX-3181's `createAppCli` (`app/src/host/cli/cli.ts`), merged with no way to add a command | **Extended**, not a second CLI. `commands` is the one mount: an `AppCommand` is parsed and listed in the help as `init`, `start` and `doctor` are; `add`, `pack` and `share` use it, and so do apps such as Teammates (`serve`, `hash-password`). `gitRepository` (from FIX-3151, through FIX-3165): `init` runs `git init` in a folder it trusts, granted in that run or already, when no repository holds it and nothing is at its `.git`, says so either way, then commits `.flow-state/settings.json` and `.flow-state/.gitignore` alone in the repository it made, as the operator unless the host's git names both `user.name` and `user.email`, else as the host author turn commits use, and `init` refuses, before writing anything, a `.flow-state/` or either file that is a link ([Amendment 3](DECISIONS.md#how-it-got-here)), and leaves an existing one alone. A `.git` that is there but is no repository (no HEAD, a link) fails `init` before trust is asked, untouched |
| The `config` schema generator | None on `main` | Turns the kit's `configSchema` into JSON Schema, marking each host-authority field with the JSON Schema key `"x-fsd-trustedOnly": true` (the TypeScript helper is `trustedOnly`). The marker and its field set (commands, `user`, `workdir`, `harness`) are FIX-3165's, renamed from `hostCommand` and widened, merged in #6328 at `296060a` ([FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101), [FIX-3165 D:250](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L250)) |

| The debt | |
|---|---|
| **Removes** | #6284's copy-and-merge, before it lands; FIX-3153 and #6284 close as superseded when this spec merges |
| **Adds** | `plugin.json`, a public format, in the measure. Pack, add and share, printed beside the measure ([ER-4](../../epics/FIX-3166/DECISIONS.md#who-owns-what)). A built bundle that lives in a plugin's tree. Two `createAppCli` options, `commands` and `gitRepository` |
| **Leaves** | Teammates' `kits/` folder, which FIX-3169 refuses by name |

**Net: up, by one public format and the sharing code.** It is the epic's stated cost; the walks
FIX-3172 removes pay for it. This PR prints the count for the `plugin.json` reader.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** shared by archive or git,
answering in another app, with only the allowed tree running. If wrong: a layout nobody can share.

**[The debt](#whats-already-here-and-the-debt), up by one format:** `plugin.json` and the sharing
code come; #6284's copy-and-merge never lands. If wrong: `plugin.json` grows into a second config.

1. **[D1](DECISIONS.md#d1) · A plugin's kit is bundled when it is packed; `add` never builds or
   runs anything.** If wrong: a plugin in git carries a built file its author must keep current.
2. **[D2](DECISIONS.md#d2) · The enable record is the host user's, never the repo's.** If wrong:
   each teammate who clones a repo adds its plugins once.
3. **[D3](DECISIONS.md#d3) · The host range names FSD's version, not an app.** If wrong: a
   plugin made for one app installs in another and reports its unmatched fills.

**Open: none.** D2 is the one to weigh. The reasoning and what lost: [DECISIONS.md](DECISIONS.md).

Feature · `app` + `engine` + `workspace` + `tools` + glossary · large · [FIX-3166](../../epics/FIX-3166/SPEC.md)
