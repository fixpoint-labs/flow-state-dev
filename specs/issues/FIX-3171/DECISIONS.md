# FIX-3171 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls are this issue's to sign. The walk's shape, its package, the report's policy and the
trust and enable rules are the epic's ([FIX-3166 → who owns what](../../epics/FIX-3166/DECISIONS.md#who-owns-what));
this spec applies them and does not reopen them.

## The tree

```mermaid
flowchart TD
  I["FIX-3171"] --> D1["D1 · a reader gets one file"]
  D1 -.->|"rejected · a reader that can list is a walk of its own"| X1["the reader gets the folder, as directory.read does"]
  I --> D2["D2 · same key in one scope stops the install"]
  D2 -.->|"rejected · nobody can tell which reviewer runs"| X2["the last plugin in name order wins"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A slot's reader is handed one file at a time, never a folder

| | |
|---|---|
| **Instead of** | Handing the reader a folder to list and claim from, as `directory.read` does today |
| **Because** | A reader that can list a folder is a walk of its own, and the epic's measure counts every one ([ER-2](../../epics/FIX-3166/DECISIONS.md#who-owns-what)). With one file per call, "no walk outside the shared walk" holds by construction, not by review |
| **Locks in** | The public shape `slot.keyed(schema, { files, read, required })`, with `read(file)` taking a path, its scope and its text. A convention whose files must be read together asks for the neighbour by path, through the file it was handed. That neighbour is confined as a pattern match is: opened through `openKitFolder` under the same plugin root, realpath-checked, and refused if it is a symlink, uses `..` or lands outside the root; the refusal fails the install, naming the path ([ER-3, ER-5](../../epics/FIX-3166/DECISIONS.md#who-owns-what)). Changing the reader's argument later breaks every kit author |

![D1: what a slot's reader is handed. One file, chosen, beside the folder. Decides it: whether a reader can become a walk of its own. Price: a convention that needs a neighbouring file must ask for it by path. Locks in the public reader shape. Flips if a convention cannot be read one file at a time](figures/d1-one-file.svg)

It comes down to the walk count: a reader handed a folder lists it, and the measure grows.

**What would change my mind:** FIX-3172 finds a Workforce convention that cannot be parsed
without listing its siblings. That is also [the epic's D2](../../epics/FIX-3166/DECISIONS.md#d2)
flip condition.

<a name="d2"></a>
## D2 · Two fills of one key in one scope stop the install; across scopes, the folder scope wins

| | |
|---|---|
| **Instead of** | The last fill in plugin-name order wins, silently |
| **Because** | Two plugins that both ship a `reviewer` worker leave the person unable to tell which one runs, and a rename of either folder would switch it. Across scopes the order is already decided: user first, folder last, and the folder wins ([ER-3](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| **Locks in** | A collision inside one scope is an install failure that names both files. To keep both plugins, the person withholds one key with the kit's existing `without`. A list slot never collides: its fills are appended in scope order, then root order |

![D2: what happens when two fills in one scope give the same key. Stop the install, chosen, beside last in name order wins. Decides it: whether a person can tell which fill runs. Price: two plugins that ship the same name need one withheld. Locks in a named install failure. Flips if keyed slots learn a merge policy](figures/d2-same-key.svg)

It comes down to which `reviewer` runs: name order picks one, and nobody sees which.

## Decided, not asked

- **The convergence point for "a file is read only from an allowed root" is the gate before the
  walk.** Every root passes it once: a folder-scope root asks `trusted`; a `plugins/<name>` root
  is enabled only when its `treeHash` equals the hash `enables(scopePath)` returns for that name,
  and `plugin` accepts its `plugin.json`. A root that fails is listed and never opened. The answers come from the
  host's trust record through `./host`, never from caller input such as a request or a setting
  (BP-031). **The gate fails closed.** With no `folders.trusted`, every folder-scope root is
  untrusted: only `kitSettings` reads its `settings.json`, no field marked with the TypeScript helper `trustedOnly`
  (the JSON Schema key `"x-fsd-trustedOnly": true`) applies
  ([FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101), merged in #6328 at `296060a`), and the
  walk skips it and lists it. Only the user scope is open by default. With no `folders.enables`
  or `folders.plugin`, every plugin root is not enabled. A fixture or test that wants a folder
  scope read writes its `trusted` answer in its own host code; the goal check's `c:no-trust` leg
  proves the omitted case loads nothing from the folder scope (Gitar, thread 4878351720).
- **The enable record is FIX-3165's `~/.flow-state/trust.json`**, one entry per scope's
  `.flow-state/` realpath, each with an optional trust grant and its `plugins: { <name>: { hash,
  enabledAt } }`; the user scope has its own entry and needs no grant. The walk reads it only
  through `readEnables(scopePath)` from `@flow-state-dev/app/host` (FIX-3176, [merged in #6328 at `296060a`](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/SPEC.md#L126)),
  handed in as `folders.enables`, because `engine` does not import `app`. No separate enables file.
- **The engine reads no manifest.** `plugin` is FIX-3173's: it reads `plugin.json` (its host range
  and its `required` list) and answers `{ fills, required, reason }`. The walk reports `reason` as
  given, so this issue does not wait on FIX-3173.
- **One tree hash.** The walk's `treeHash(root)` is the only hash of a plugin tree. FIX-3173's
  `add` imports it and records it with `enablePlugin` (FIX-3176, merged in #6328 at `296060a`), so the two can
  never disagree.
- **Layout entries are not fills.** At a scope root, FIX-3165's own entries (`settings.json`,
  `data/`, the keys file, `plugins/` itself) are neither read nor reported; their names come from
  `@flow-state-dev/core/flow-state-dir`, so the walk spells none. At a plugin root, `plugin.json`
  and `kit/` are FIX-3173's layout, loaded by the host, not by a slot.
- **A pattern is relative to the root and confined to it after realpath.** It matches only what
  `classify` calls a real file. A symlink or unreadable entry fails the install, as today ([ER-5](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).
- **The report prints on every start, to stderr, with or without a terminal,** grouped by folder
  with a count, and is also returned to the host as a value, so FIX-3165's CLI and the devtool
  show it without parsing text.
- **`required: true` on a slot means at least one fill, file or code.** A slot filled only in
  code satisfies it.

<a name="decided-hooks"></a>
- **A plugin's `hooks/` files fill hook points through this issue's reader** (the EM, on the
  Architect's comment 7604337569 on #6341; [the epic's call](../../epics/FIX-3166/DECISIONS.md#decided-hooks-reader)).
  This issue owns every `slot.*` option, so a follow-up PR, after #6342 merges, adds `files` and
  a reader to `slot.hooks`. The shared walk feeds it like any slot, and each fill it merges carries
  a file-sourced origin. A file-sourced fill for a hook no installed flow declares is an
  install-report line, and fails the install only if it is `required` ([D3, ER-5](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).
  FIX-3173 adds no reader of its own. A dead fill from code is FIX-3185's refusal. The follow-up
  extends this issue's goal check with a hooks case, and prints the count as #6342 does.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A walk per slot, each matching its own pattern | Reads every root once per slot; the epic fixed one walk per scope ([ER-2](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| Read `plugin.json` and the enable record in the engine | Puts host files in `engine` and makes this issue wait on FIX-3173's format |
| Keep `unclaimed()` and soften it to a warning | The epic chose a new policy layer, because `unclaimed()` stops the app by design ([D3](../../epics/FIX-3166/DECISIONS.md#d3)) |

## Analysis

Run over the set, not per member: see the spec-set PR body.

## How it got here

- **Drafted (2026-12-10)** — in the epic's spec set (#6326), against the merged epic spec and
  FIX-3165's merged contracts (#6320, `3f16e9d`). The trust and enable checks became one gate,
  answered by the host, so the engine reads no host file.
- **Review (2026-12-10)** — the gate fails closed: an omitted `trusted` trusts no folder scope
  (Gitar, thread 4878351720). The enable is read from FIX-3165's `trust.json` through
  `readEnables`. Layout entries are not fills (set review).
- **Amendment 1 (2026-12-10, epic amendment PR)** — the enable record and `trustedOnly` are
  merged in #6328 at `296060a`, so the gate's untrusted case names `trustedOnly` (was
  `hostCommand`). Cursor's security review 6287348746, item 3: a neighbour a reader asks for by
  path is confined as a pattern match is (D1's lock, ER-3), with a `c:escape` case and its
  control. D1 and D2 otherwise unchanged.
- **Amendment 1, review round 1 (#6329)** — wording only: the marker named as the TypeScript
  helper `trustedOnly` and the JSON Schema key `"x-fsd-trustedOnly": true`.
- **Epic amendment 3 (2026-12-10)** — the plugin `hooks/` reader had no owner (the Architect's
  comment 7604337569 on #6341). This issue owns it, in a follow-up PR after #6342
  ([decided](#decided-hooks)). D1 and D2 unchanged.

**Open: none.**
