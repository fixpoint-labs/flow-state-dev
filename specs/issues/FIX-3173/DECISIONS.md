# FIX-3173 · Decisions

[Spec](SPEC.md) · **Decisions**

Three calls are this issue's. The manifest's ownership, bundled code, and the guards on remotes
and archives are the epic's ([ER-6, ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what)); so
is enabling an added plugin by the hash of its tree ([decided](../../epics/FIX-3166/DECISIONS.md#decided-enable)).

## The tree

```mermaid
flowchart TD
  I["FIX-3173"] --> D1["D1 · bundled at pack · add never builds"]
  D1 -.->|"rejected · code runs before anyone allowed it"| X1["build at add, on the friend's machine"]
  I --> D2["D2 · the enable record is the host user's"]
  D2 -.->|"rejected · a pull request could enable its own plugin"| X2["an enable file committed in the repo"]
  I --> D3["D3 · the host range names FSD's version"]
  D3 -.->|"rejected · a plugin per app"| X3["a range per app"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A plugin's `kit/` is bundled when it is packed or built; `add` never builds and never runs plugin code

| | |
|---|---|
| **Instead of** | Building `kit/` at `add`, on the friend's machine, from its source |
| **Because** | A build runs the plugin's build-time code and resolves its imports before the person has allowed anything. The enable must bind the bytes shown ([ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what)), and a bundle is those bytes |
| **Locks in** | `kit/bundle.mjs` is part of a plugin's tree: shown, hashed and enabled with it. It holds `kit/` and every code file beside a convention (`workforce/**/blocks/*.ts` and the like), which in a plugin are never `fsdev gen`'s ([ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what)). `pack` always rebuilds it, with FIX-3165's `bundleEntry` (platform `node`, `HOST_LIBRARIES` left out). A plugin shared by git carries the bundle in its commits, and `add` refuses a `kit/` without one |

![D1: when a plugin's kit is built. At pack, chosen, beside at add. Decides it: whether code runs before the person allows it. Price: a built file in the plugin's tree that its author keeps current. Locks in the bundle as part of the hashed tree. Flips if bundling becomes a pure function of its source](figures/d1-bundle-at-pack.svg)

It comes down to code before consent: building at `add` runs it first.

<a name="d2"></a>
## D2 · The enable record is the host user's, in the trust record's file, never a file in the repo

| | |
|---|---|
| **Instead of** | An enable file committed in the repo's `.flow-state/`, so a teammate who clones gets the plugins enabled |
| **Because** | A committed enable is written by whoever writes the repo: a pull request could add a plugin and its enable in one commit. The plugin's code runs as the host's OS user, so that user records what it allowed, as with folder trust ([A1](../../epics/FIX-3166/DECISIONS.md#decided-trust)) |
| **Locks in** | The enable lives in FIX-3165's `~/.flow-state/trust.json`, never inside the folder it vouches for: under the entry for the scope's `.flow-state/` realpath, `plugins: { <name>: { hash, enabledAt } }`. The user scope has its own entry and needs no trust grant. `add` writes it only through `enablePlugin(scopePath, name, hash)` from `@flow-state-dev/app/host` (FIX-3176, merged in #6328 at `296060a`: [the shape](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L28), [the exports](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/SPEC.md#L126)), atomically under a lock; FIX-3171's walk reads it through `readEnables`. A teammate who clones a repo with committed plugins sees each as "not enabled", with the `add` command that shows it, once |

![D2: where an added plugin's enable is kept. The host user's record, chosen, beside a file in the repo. Decides it: whether a pull request can enable its own plugin. Price: each person who clones adds the repo's plugins once. Locks in a per-user record keyed by scope path. Flips if repo plugins become hash-pinned by review](figures/d2-enable-record.svg)

It comes down to a pull request: a committed enable lets one enable its own code.

**What would change my mind:** the owner makes folder trust content-bound, the question open
with the owner. A reviewed, hash-bound repo could then carry its own enable.

<a name="d3"></a>
## D3 · `plugin.json`'s host range names FSD's version, not an app's

| | |
|---|---|
| **Instead of** | A range per app (`"teammates": ">=1.0"`), so a plugin declares the apps it fits |
| **Because** | What a plugin depends on is the foundation's slot API and the host libraries, which move with FSD's version. Which slots an app offers is already handled: unmatched fills are reported, and `required` fails the install ([FIX-3166 D3](../../epics/FIX-3166/DECISIONS.md#d3)) |
| **Locks in** | `"host": { "flow-state-dev": "<range>" }`, checked by `add` (a refusal) and at each start (a "not compatible" line, and the plugin fills nothing). A plugin that needs one app's slots says so with `required` |

![D3: what a plugin's host range names. FSD's version, chosen, beside a range per app. Decides it: whether one plugin works in many apps. Price: a plugin made for one app installs elsewhere and reports its unmatched fills. Locks in one host field. Flips if apps diverge in what one slot means](figures/d3-host-range.svg)

It comes down to one plugin in many apps: a range per app makes it per-app.

## Decided, not asked

- **Where the code lives:** `plugin.json`'s schema and reader, `pack`, `add`, `share`, the
  fetch and the hash, and the gate's `plugin` answer are host code, in FIX-3165's
  `@flow-state-dev/app`, in their own folder (`src/host/plugins/`) and exported from
  `@flow-state-dev/app/host`, beside the trust record. There is no `./plugins` subpath: FIX-3165
  locks the package to `./kit`, `./host` and `./react` ([its D2](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L54)).
  `engine` gains no git, network or manifest code.
- **What `add`, `pack` and `share` do is this issue's, and so is the mount.** The FIX-3165 epic
  owns the CLI host, `createAppCli`, built in its child FIX-3181. This issue owns its one mount,
  `createAppCli({ commands })`, which puts these commands beside `init`, `start` and `doctor`
  and which apps such as Teammates (`serve`, `hash-password`) use too, and
  `createAppCli({ gitRepository })` ([the seam](../../epics/FIX-3166/DECISIONS.md#coordination-seams)).
- **`add` into a repo's `.flow-state/plugins/` needs that folder trusted.** `add` checks trust
  before it fetches, and fails naming the folder and `init`, with nothing fetched, renamed or
  recorded; `enablePlugin` is the write-time backstop ([FIX-3176 D:89](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L89)).
  The user scope needs no trust.
- **The convergence point for "only an allowed tree runs" is FIX-3171's gate.** It compares the
  walk's `treeHash` with `readEnables`, then asks `plugin` about `plugin.json`. The host imports
  `kit/bundle.mjs` only for a plugin root the gate passed, never on its own check.
- **`add`, in order:** check the source's shape; for the folder scope, check the folder is
  trusted; fetch into a temp folder; inspect (limits,
  imports, `plugin.json`, the range, a bundle when `kit/` exists); show the tree and hash; on
  allow, rename into `<scope>/plugins/<name>/` and record. Adding a name that exists shows both
  hashes and replaces on allow. The default scope is the folder scope.
- **`share`** packs and prints the two ways to add it: the archive's path, and the git URL when
  the folder is a repo with a remote. Nothing is uploaded.
- **The archive** is `<name>-<version>.fsd-plugin.tgz`, at most 20 MB and 2,000 files, regular
  files only, extracted confined to the temp folder.
- **`config`:** generated from the carried kit's read-only `configSchema`. Values live under
  `plugins.<name>` in `settings.json`, through `kitSettings`. Host-authority fields are marked as
  FIX-3165 and FIX-3176 set it, merged in #6328 at `296060a`: the TypeScript helper is
  `trustedOnly` and the JSON Schema key is `"x-fsd-trustedOnly": true`. This issue only
  generates that key from the kit's `configSchema` ([FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101),
  [FIX-3165 D:250](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L250)).
- **The glossary's *Plugin* entry**, added in this PR beside *Kit*: "A folder that fills an
  app's slots: a `plugin.json`, convention folders such as `workforce/`, and an optional bundled
  `kit/`. Added with `add`, which shows the tree and enables that exact tree. Not a kit; it may
  carry one." It retires no word ([ER-8](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).
- **The split trigger** the epic set ([FIX-3166 → Analysis](../../epics/FIX-3166/DECISIONS.md#analysis))
  did not fire: besides `plugin.json`, the only new format is the archive, which is #6284's.

## Considered and dropped

| Alternative | Why not |
|---|---|
| npm packages as plugins | A package is needed only for native code ([ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what)), and an install script runs code before consent |
| Keep `kits.lock.json` per app folder | The record would be in the repo, D2's rejected option |
| A separate enables file in `~/.flow-state/` | FIX-3165's `trust.json` already holds the host user's per-folder grants; a second file is a second allow list ([one allow file](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L180), merged in #6328 at `296060a`) |
| A backup of the replaced tree, as #6284 kept | The source (an archive or a git ref) is the backup |

## Analysis

Run over the set, not per member: see the spec-set PR body.

## How it got here

- **Drafted (2026-12-10)** — in the epic's spec set (#6326). FIX-3165's seam items folded the
  same day: the config marker (`x-fsd-trustedOnly`, pending #6328), and the enable in `trust.json` through FIX-3176's
  `enablePlugin`.
- **Set review (2026-12-10)** — code beside a convention is bundled with `kit/`, so a plugin's
  blocks never reach FIX-3172's `code` slot; the goal check uses a fixture kit's fill, so it no
  longer waits on FIX-3172.
- **Amendment 1 (2026-12-10, epic amendment PR)** — FIX-3165's calls folded: the code exports
  from `./host`, from its own folder, not a `./plugins` subpath; this issue owns the `add`,
  `pack` and `share` commands, which FIX-3181's `createAppCli` mounts; `add` into an untrusted
  folder fails naming `init`, since `enablePlugin` throws there. The enable record and
  `trustedOnly` cited as merged in #6328 at `296060a`. D1 to D3 unchanged.
  *The mount superseded by Amendment 2 (2026-12-11).*
- **Amendment 1, review round 1 (#6329)** — wording only: the trust rule stated once, with
  `enablePlugin` as the backstop; the `config` marking follows FIX-3165 and FIX-3176, and this
  issue only generates the key; `createAppCli`'s ownership; `bundleEntry` and `kitSettings`
  specced on main, code pending.
- **Epic amendment 3 (2026-12-10)** — one line: `hooks/` fills through FIX-3171's `slot.hooks`
  reader, and this child adds none ([the epic's call](../../epics/FIX-3166/DECISIONS.md#decided-hooks-reader)).
  D1 to D3 unchanged.
- **Amendment 2 (2026-12-11)** — FIX-3181 merged with no way to mount a command, so this issue
  took the mount in a second PR: `createAppCli({ commands })`, the one mount, which `add`,
  `pack` and `share` and apps such as Teammates (`serve`, `hash-password`) use. It also owns
  `createAppCli({ gitRepository })`, which came from FIX-3151 through FIX-3165. D1 to D3
  unchanged.
- **Amendment 3 (2026-12-11)** — `gitRepository`'s `init` also commits
  `.flow-state/settings.json` and `.flow-state/.gitignore`, staged by name and nothing else, as
  `<app> init: folder settings`, only into a repository that run made. A repository with no
  commit has no HEAD, so the first coding task failed with "no HEAD to cut the run's branch
  from" (#6378), and [FIX-3169 D1](../FIX-3169/DECISIONS.md#d1) locks in a repository whose
  first commit holds the settings. Teammates has no `init` of its own, so the commit is the
  kit's. The commit falls back to the host author turn commits use (`fsdev host
  <host@fsdev.invalid>`, workspace's one fallback for host-made commits) unless the host's git
  names both `user.name` and `user.email`; it is set in that command's env and written to no
  config. Like every host git call, the commit runs no hooks; the operator's signing config
  applies. With the option or without, a `.flow-state/` there that is a link, or a settings file
  or `.gitignore` there that is, fails `init` by name before anything is written or asked:
  `init` would write through it and git would commit it as a link. A failed commit exits 1
  naming it and keeps the repository. D1 to D3 unchanged.

**Open: none.**
