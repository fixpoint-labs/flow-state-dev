# FIX-3337 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are the
sign-off surface. D2 and D3 each go against a point in the 12-19 Linear comment on this issue;
their cards say why.

## The tree

```mermaid
flowchart TD
  I["FIX-3337"] --> D1["D1 · package.json is the one manifest<br/>flowState key"]
  D1 -.->|"rejected"| X1["keep plugin.json beside package.json<br/>two names and versions to keep in step"]
  I --> D2["D2 · a plugin dependency installs once per app<br/>as its own plugin · FSD picks the version"]
  D2 -.->|"rejected"| X2["each plugin's own node_modules<br/>nothing registers the kit once, and copies skew"]
  I --> D3["D3 · nothing runs to install<br/>libraries bundled at pack"]
  D3 -.->|"rejected"| X3["npm install on add, scripts on a yes<br/>code nobody was shown"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · `package.json` is a plugin's one manifest: FSD's fields go under `flowState`, the host range is a peer dependency, and `plugin.json` is refused by name

| | |
|---|---|
| **Instead of** | Keeping `plugin.json` for FSD's fields beside a `package.json` for dependencies and tests (Grafana's split) |
| **Because** | A plugin with both files has two names and two versions, and nothing keeps them in step. `package.json` already carries `name`, `version`, `description` and every dependency source Jake named. The host range is a peer dependency on `@flow-state-dev/core`, which is what it always meant ([FIX-3173 D3](../FIX-3173/DECISIONS.md#d3)) |
| **Locks in** | The `flowState` key and its fields (`required`, `config`) become public, for every plugin author. Every plugin today stops loading until it is moved; before 1.0 an old `plugin.json` is refused by name, never read as a fallback (BP-034). Pack moves it for a source folder; an installed copy has to be re-added |

![D1, where a plugin's FSD fields live. Chosen: package.json under a flowState key. Instead of: plugin.json beside package.json. Decides it: one name and one version, where two files carry two of each with nothing keeping them in step. Price: every plugin today has to be moved before it loads again. Locks in the flowState key for every author; flips if npm tools rewrite package.json in a way that breaks the key](figures/d1-one-manifest.svg)

It comes down to one name and one version: two files carry two of each, and they drift.

**What would change my mind:** an npm tool that rewrites or drops an unknown top-level key. None
of npm, pnpm or yarn do; `flowState` is the same pattern as `eslintConfig` or `prettier`.

<a name="d2"></a>
## D2 · A plugin dependency installs once per app, as its own plugin, and FSD picks the one version

| | |
|---|---|
| **Instead of** | Each plugin's own `node_modules`, with the package manager settling version conflicts (the 12-19 comment's "kits live in the plugin's own install") |
| **Because** | A kit is registered once per app (`createFlowState` refuses one listed twice), so something has to install and register it exactly once, and that is Add installing it as a plugin. A copy inside each dependent would still let the dependent's code run, since kits match by name, but that code is whatever version the dependent was packed with, not the registered one, and any state the kit's module holds splits in two. A package manager settles a conflict by keeping two copies, which is the same skew. So every dependent shares one installed plugin, at a version every dependent's range accepts |
| **Locks in** | A kit someone else depends on is published in plugin form: a `package.json` with `flowState`, a built `kit/bundle.mjs`, and an `exports` entry pointing at it, so `npm install` and an author's tests import the same kit FSD loads. Two plugins whose ranges for one dependency don't overlap can't be installed in one folder; the second Add is refused, naming both plugins and both ranges. Each dependency shows on the Plugins page as a plugin of its own |

![D2, where a plugin's kit dependency lives. Chosen: installed once per app as its own plugin. Instead of: each plugin's own node_modules. Decides it: the kit is registered once, so the code a dependent calls has to be that copy; a copy per dependent skews in version and splits its state. Price: ranges that don't overlap are refused. Locks in plugin form for shared kits; flips if dependencies were only ever libraries](figures/d2-once-per-app.svg)

It comes down to one registration: the code a dependent calls must be the copy that was registered.

**What would change my mind:** dependencies that are only ever libraries. They never needed
sharing, and D3 bundles them.

<a name="d3"></a>
## D3 · Nothing runs to install: no package manager and no install scripts; libraries are bundled at pack from `devDependencies`

| | |
|---|---|
| **Instead of** | Running `npm install --ignore-scripts` in each plugin folder on Add, with scripts allowed on a yes (the 12-19 comment's suggestion for FIX-3249) |
| **Because** | Add never runs plugin code, and it enables exactly the bytes it showed ([FIX-3173 D1](../FIX-3173/DECISIONS.md#d1)). An install would put a `node_modules` tree beside the plugin that nobody was shown and no hash covers. Pack already bundles every package a kit imports, so a library needs nothing at the host. That leaves `dependencies` meaning one thing: the plugins that must be installed beside this one |
| **Locks in** | A library goes in `devDependencies`; pack refuses one in `dependencies` and says where it goes. A library with native code (a `.node` binary) can't be used by a plugin. A plugin dependency is fetched as bytes (an npm tarball, a Git tree) and shown, never installed by a tool. FIX-3249's map gets no "allow scripts" entry, because there is nothing to allow |

![D3, how a plugin's dependencies reach the host. Chosen: nothing runs; libraries bundled at pack, plugin dependencies fetched as bytes and shown. Instead of: npm install on Add with scripts on a yes. Decides it: the approval covers exactly the bytes enabled, where an install adds a node_modules tree nobody was shown. Price: no native libraries. Locks in dependencies as plugins only; flips if a plugin needs a native module](figures/d3-nothing-runs.svg)

It comes down to the approval card: an install adds code it never showed.

**What would change my mind:** a real plugin that needs a native module. Then an install step
behind its own approval is worth its cost, and it lands with FIX-3249.

## Decided, not asked

- **Sources are the three Jake named, as `package.json` writes them.** A version range is an npm
  package; `git+https:` / `git+ssh:` is a Git address (the same `https` / `ssh` admission add
  has); `file:` is a folder. A folder dependency is never fetched or copied: it names a plugin
  that must already be installed and on, in any scope the start reads. Every dependency is
  matched by package name: the `dependencies` key must equal the installed plugin's
  `package.json` name, and a `file:` path is only the author's local hint for `npm install`. If it isn't, that one
  plugin doesn't load and the install report names the folder; the rest of the start runs.
- **One allow covers the whole set**, from the terminal and from the Plugins page (its one
  preview carries every tree). The card lists the plugin and every dependency it lacks, each
  with source, version, hash and what it replaces. Refused or failed, nothing is enabled: add's
  one-tree put-back covers the set. Trust rules are add's.
- **Scope.** A dependency installs into its dependent's scope. A copy already in any scope the
  start reads counts when it satisfies the range, and is never installed a second time (if it is
  off, the same card turns it on); one that
  doesn't is refused by name, not shadowed. A user-scope plugin can't depend on a folder-scope
  one, because the next folder wouldn't have it.
- **One gate rule** (the convergence point for "a dependency is there"): a plugin passes the gate
  only if each declared dependency passed it. Missing, off, untrusted, changed since its enable,
  or an absent folder: that plugin drops with the reason, and the rest of the start runs. The
  start reads this one rule; add, the page and remove only report it.
- **Load order is the kits' `requires`.** `createFlowState` already orders kits and refuses loops
  and missing kits. Add refuses a dependency loop among plugins before anything is fetched
  twice. A file-only plugin dependency needs presence, not order.
- **One module instance.** At pack, a declared plugin dependency stays an import. At start, the
  import hook resolves it to the exact URL the host imports that dependency's kit from, and only
  for a dependency that passed the gate, so no ungated code runs. A plugin's undeclared bare
  import is still refused.
- **Host kits come from the app.** `@flow-state-dev/*` resolves from the app that runs (Teammates),
  not from `@flow-state-dev/app`, so a plugin can import `@flow-state-dev/workforce` instead of
  faking it. A package the app doesn't ship refuses the plugin by name.
- **`dependencies` and `requires` agree, both ways.** Pack refuses a kit `requires` entry whose
  kit no dependency or peer dependency provides, and a plugin dependency that carries a kit the
  plugin's kit doesn't `require` (so the kit could install first out of order). A dependency
  with no kit needs presence only. Pack also refuses a `flowState.required` file that `files`
  would leave out.
- **Version choice.** Ranges are npm's (`^`, `~`, `||`, `*`); today's range check takes only
  plain comparators, so it grows to npm's grammar. Add resolves the whole proposed set together:
  for each dependency, the highest version every dependent's range accepts, installed or new. An
  installed copy that still satisfies every range is kept; a newer one that satisfies them all
  shows as a replacement on the same card; none is a refusal naming the plugins and ranges.
- **Removal.** An enable records whether Add brought the plugin in only as a dependency. The
  remove card offers such a plugin once nothing installed needs it; a plugin added on its own
  is never offered. Turning off or removing a plugin others need is allowed, and the card names
  the plugins that stop loading (the gate rule does the rest).
- **Host kits.** A peer dependency on a `@flow-state-dev/*` kit is checked against the app's
  installed version. A kit the app ships but leaves out waits on FIX-3297's switch.
- **Telling a plugin from a library.** Pack reads each dependency's `package.json` from the
  author's `node_modules`, where pack already resolves the imports it bundles, and refuses one
  without `flowState`, naming `devDependencies`. Add checks again on the fetched tree: a
  dependency without `flowState` is refused before anything is enabled.
- **What a plugin ships.** Pack honours `package.json` → `files` (npm's own field), and always
  leaves out `node_modules` and lockfiles. `package.json` joins the walk's plugin layout, so it
  is never reported as a file no slot reads.
- **Git refs.** `clone` grows a ref: `#<ref>` on a Git address clones that tag or branch, under
  the same caps and admission. No ref clones the default branch, as `clone` does today. A ref is
  a name only (`^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`, no `..`, no `:`), refused by name
  otherwise, and reaches git only as `--branch <ref>` before the `--` that precedes the URL.
- **Resolve, then fetch.** Add resolves the whole missing set first (dedupe by name, ranges,
  scope, loops), then fetches each package at most once per Add or preview. The start never
  contacts a registry or a Git host: it reads only what is on disk and enabled.
- **A plugin's kit is named after the plugin.** Pack refuses a kit whose `kitName` isn't the
  package name. That one rule is the mapping the `requires` check and the gate rule read.
- **The plugin's name is the package name**, checked by the rules `plugin.json`'s name has today.
  Scoped names (`@acme/tally`) are refused by name in this issue; npm-style scoped folders are a
  follow-up only if a real plugin needs one.
- **The registry** is `registry.npmjs.org`. No `.npmrc` is read, from the working folder or the
  plugin's tree, and no npm credential is read or sent: a plugin's author, not the person adding
  it, writes those files. Another registry is an explicit option of Add's caller (the goal
  check's loopback registry is one), never a file. The fetch may use a maintained library that
  resolves a version and downloads a tarball and runs nothing (the implementer's pick), but
  every request, the packument and the tarball, goes through the public-URL guard on each
  redirect (`fetchValidated` and `assertPublicHttpUrl`, in `packages/tools/src/_internal/`
  today, shared rather than copied), and a tarball whose host isn't the registry's is refused.
  v1 is bounded to a range, one version, one tarball, with integrity and add's size limits
  checked. An npm tarball's `package/` folder is unwrapped before inspection. Private-registry
  credentials, aliases and workspaces are out of scope.
- **A dependency's Git host is a public one.** The user typed the top plugin's address; a
  dependency's address was written by that plugin's author. So beyond `checkRemoteShape`, a
  dependency's Git host passes the same public-host check: a loopback, private or link-local
  host is refused by name, judged on the address actually connected to as well as the literal.
  `git+` and the `#<ref>` fragment are stripped before the check. A dependency is cloned with
  none of the host's credentials: no `HOST_REMOTE_PASS` variables, no credential helpers. Those
  are for a remote the operator typed. A loopback Git server for the goal check is the host's
  opt-in for that run, never a URL the plugin named.
- **The set is capped before anything is fetched.** Resolution refuses a missing set of more than
  a fixed count of plugins, and the fetch stops once the set's total bytes pass a fixed cap (each
  package still under add's own limits). The caps are the implementer's numbers, named in the
  refusal.
- **Tests** are the author's: `scripts.test` and `devDependencies` run in their own folder.
  Pack and add never run them, and `node_modules` stays out of every pack, as today.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Two files, `plugin.json` and `package.json` (Grafana's split) | The simpler change, and Jake was open to it. Two names and versions to keep in step; D1 |
| Bundle every dependency, kits too, into the dependent's bundle | No install step at all. Nothing then registers the kit, and each dependent calls its own, possibly older, copy. The goal's control is this shape |
| A separate `flowState.plugins` list for plugin dependencies, libraries in `dependencies` | Keeps npm's usual meaning of `dependencies`, but the author names each plugin dependency twice: once so `npm install` fetches it for tests, once for FSD |
| A package manager with scripts off | Fewer lines of ours. Builds `node_modules` that no card showed; D3 |

## Analysis

2026-12-20 · watermark 2026-12-20 (issue filed) · **Right approach, with folds.**

1. **Reuse** — `reuse-review`: resolution, the multi-tree allow, the gate rule, the hook and the
   pulled-in mark each extend an existing piece; the registry client is genuinely new. See
   [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — VS Code keeps its manifest in `package.json`, bundles npm libraries at package
   time and installs `extensionDependencies` from its marketplace (D1, D3). JetBrains installs
   required plugins by id. Grafana splits `plugin.json` from `package.json` (D1's loser).
   Obsidian has no dependencies. None solves version ranges between plugins (from memory).
3. **Other shapes** — bundle everything; a separate plugins list; a package manager with scripts
   off. All in *Considered and dropped*.
4. **New factors** — none since the issue was filed today.
5. **Necessity** — earns its place: Jake names plugin limits as the blocker for what comes next.
6. **Ergonomics** — an author writes a normal `package.json`; `npm install` and `npm test` work
   as in any package.
7. **Concerns**, each disposed:
   - D2 said a second kit copy can't run. It can (kits match by name). **Folded**: D2 now rests
     on one registration and version skew.
   - Scope: a plugin in two scopes fails the whole start. **Folded**: the scope rule above.
   - A missing dependency failed the whole start, and refusing turn-off didn't cover a changed
     tree. **Folded**: one gate rule.
   - Other readers of `plugin.json` (the walk's layout, admin, drafts, skills, fixtures), the
     Plugins page path, host kits from the app, and Git refs were missing. **Folded** into
     *What's already here*, *Adds* and *Decided, not asked*. The net moved from flat to up.
   - Pack must treat declared dependencies as externals before it imports its own bundle, and the
     dependency check needs a plugin-to-`kitName` mapping. **Recorded** for the implementer.

## How it got here

- **Draft** — framed as one Add installing what a plugin needs; `package.json` replaces
  `plugin.json` (Jake's lean), dependencies install as plugins of their own, fetched as bytes;
  builds on add's fetchers, kit `requires` ordering and the import fence.
- **Analysis** — D2 re-argued on one registration; a scope rule and one gate rule added; the
  Plugins page, host kits and Git refs brought in; net flat → up. The goal check gained the
  range, loop, page and author legs.
- **Security review** — the registry fetch no longer reads `.npmrc` and goes through the
  public-URL guard; Git refs are names only; a dependency's Git host must be public and is
  cloned with no host credentials; the set is
  capped before fetch. Direction unchanged.

**Open: none.**
