# FIX-3337 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are the
sign-off surface. D2 goes against a point in the 12-19 Linear comment on this issue, and its card
says why. D3 was reworked on Jake's 12-20 ask: its card says which restrictions a loaded plugin
makes pointless and which are kept.

## The tree

```mermaid
flowchart TD
  I["FIX-3337"] --> D1["D1 · package.json is the one manifest<br/>flowState key"]
  D1 -.->|"rejected"| X1["keep plugin.json beside package.json<br/>two names and versions to keep in step"]
  I --> D2["D2 · a plugin dependency installs once per app<br/>as its own plugin · FSD picks the version"]
  D2 -.->|"rejected"| X2["each plugin's own node_modules<br/>nothing registers the kit once, and copies skew"]
  I --> D3["D3 · libraries install with npm<br/>your folder: a normal project · others': scripts off by default"]
  D3 -.->|"rejected"| X3["nothing runs · libraries bundled at pack<br/>guards what an enabled plugin can do anyway"]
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
sharing, and npm installs them like any library (D3).

<a name="d3"></a>
## D3 · Libraries install with npm: your own folder plugin is a normal npm project, and others' plugins install from their lockfile with scripts off until allowed

**Are the old restrictions needed?** Mostly not. An enabled plugin's code already runs inside
the app with the app's rights: it can import Node built-ins, `child_process` and `fs` included.
The confined build limits what a Plugin Builder draft can import, not what it can do. So an
install script grants nothing a plugin doesn't have once it is on, and refusing scripts,
native modules and `npm install` cost authors far more than it protected. Three things are
still worth keeping, because they are cheap and an install can break them where a load can't:
nothing runs before the yes; what runs is what the card showed; and npm is never pointed at a
private host or handed a credential. Scripts off for other people's plugins stays as a default
with a switch, because a script runs at Add for every package in the tree, before the plugin
has loaded once, and most libraries don't need one.

| | |
|---|---|
| **Instead of** | Nothing runs to install: libraries bundled at pack from `devDependencies`, no native modules, `dependencies` meaning plugins only (this card before 12-20) |
| **Because** | The restriction guarded a door an enabled plugin already has open, and its price landed on building plugins: no native libraries, no normal install, drafts that can't be run under a harness. npm with a lockfile keeps the approval honest: the lockfile pins each library by integrity hash, the card shows it, and the installed tree's hash goes in the enable |
| **Locks in** | Three modes. **Your own folder** (a plugin loaded in developer mode from its source folder, a Plugin Builder draft included): you run `npm install` yourself, so scripts, native modules, tests and the harness work as in any npm project; the Plugins page marks it *developer*, and it is re-checked by hash at each start. **A package or Git plugin**: after the yes, Add runs `npm ci --omit=dev --omit=peer` from its `package-lock.json`, with scripts off; prebuilt native libraries work; the card lists its libraries and marks those with an install script, and a switch on the card allows scripts for that plugin. **Safe mode**, an app setting on by default, is what keeps scripts off for package and Git plugins; turned off, they run for all of them, and the card still marks them. `dependencies` means libraries, as npm means it; plugin dependencies move to `peerDependencies` (D2's shared copy, which npm also gives an author for tests and `--omit=peer` keeps out of the install). A package or Git plugin with libraries ships its lockfile |

![D3, how a plugin's libraries reach the host. Chosen: npm installs them; your own folder plugin is a normal npm project, and others' plugins install from their lockfile with scripts off until allowed. Instead of: nothing runs, libraries bundled at pack. Decides it: an enabled plugin already runs with the app's rights, so the old restriction protected little and cost every author native libraries, a normal install and a harness run. Price: Add needs npm, the network and a lockfile for a plugin with libraries. Locks in dependencies as libraries and plugin dependencies in peerDependencies; flips if plugins ever run confined from the app](figures/d3-install-by-owner.svg)

It comes down to what a script adds: nothing an enabled plugin lacks.

**What would change my mind:** plugins running confined from the app (a worker, a VM). Then a
script is new power, safe mode should not turn off, and the old card comes back for others'
plugins.

## Decided, not asked

- **Sources are the three Jake named, as `package.json` writes them, under `peerDependencies`.** A version range is an npm
  package; `git+https:` / `git+ssh:` is a Git address (the same `https` / `ssh` admission add
  has); `file:` is a folder. A folder dependency is never fetched or copied: it names a plugin
  that must already be installed and on, in any scope the start reads. Every dependency is
  matched by package name: the `peerDependencies` key must equal the installed plugin's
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
  for a dependency that passed the gate, so no ungated code runs. A bare import of a package in
  the plugin's `dependencies` resolves from the plugin's own `node_modules`; host libraries still
  resolve from the app; any other bare import is still refused.
- **Host kits come from the app.** `@flow-state-dev/*` resolves from the app that runs (Teammates),
  not from `@flow-state-dev/app`, so a plugin can import `@flow-state-dev/workforce` instead of
  faking it. A package the app doesn't ship refuses the plugin by name.
- **`peerDependencies` and `requires` agree, both ways.** Pack refuses a kit `requires` entry whose
  kit no peer dependency provides, and a plugin dependency that carries a kit the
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
- **Telling a plugin from a library** is the field it sits in. A peer dependency is a plugin (its
  `package.json` has `flowState`) or a host package (`@flow-state-dev/*`); pack refuses any
  other peer, and a `dependencies` entry whose package has `flowState`, naming the other field.
  Add checks the same on the fetched trees before anything is enabled.
- **What a plugin ships.** Pack honours `package.json` → `files` (npm's own field), always
  leaves out `node_modules`, and always includes `package-lock.json`; a plugin with `dependencies`
  and no lockfile is refused at pack and at Add. Pack bundles the plugin's own files only; its
  libraries stay imports, installed at Add. `package.json` joins the walk's plugin layout, so it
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
- **How Add runs npm** for a package or Git plugin. After the yes, never before: a refused card
  leaves no `node_modules`. In a temp copy of the fetched tree: `npm ci --omit=dev --omit=peer`,
  plus `--ignore-scripts` unless the card's switch or safe mode allows them. The same registry
  rule as the plugin fetch: one registry passed on the command line, no user or global npm
  config, a `.npmrc` in the tree refused by name, an environment with no tokens and a temp
  `HOME`. Before npm starts, every `resolved` URL in the lockfile must be on the registry host or
  a public Git host, so the lockfile can't send npm anywhere else. Two hashes, one per stage:
  the card shows the fetched tree's hash (plugin files and lockfile, no `node_modules`); Add
  checks the tree still has that hash before `npm ci`; the enable then records the installed
  tree's hash, `node_modules` included, so a changed `node_modules` fails the gate. A
  host with no `npm` refuses such a plugin by name; one with no libraries needs no npm.
- **The script switch** is stored in the plugin's enable, by tree hash, so a new version asks
  again. The card shows which libraries carry an install script (the lockfile's
  `hasInstallScript`), so the person allows something named.
- **Developer mode** loads a plugin from its source folder on this machine: a folder the person
  links, or a Plugin Builder draft. FSD runs nothing in it; the author's own `npm install`,
  `npm test` and harness runs work there. It is trusted as the folder's owner's, never shared
  or packed as is (pack builds the shippable copy), and gated by the folder's hash at each
  start like any plugin. A developer-mode plugin can be a folder dependency of another.
- **Tests** are the author's: `scripts.test` and `devDependencies` run in their own folder, where
  plain `npm install` also brings the peer plugins. Pack and Add never run them, and
  `node_modules` stays out of every pack.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Two files, `plugin.json` and `package.json` (Grafana's split) | The simpler change, and Jake was open to it. Two names and versions to keep in step; D1 |
| Nothing runs to install: libraries bundled at pack, no native modules (D3 before 12-20) | No npm at the host. Guards against scripts a plugin's own code could already run once on, and costs authors native libraries, a normal install and a harness run; D3 |
| Plugin dependencies in `dependencies`, split from libraries by `flowState` | One field, as first drafted. Then `npm ci` installs a copy of each plugin dependency inside the dependent, which D2 rules out, unless FSD rewrites the manifest and the lockfile no longer matches |
| Bundle every dependency, kits too, into the dependent's bundle | No install step at all. Nothing then registers the kit, and each dependent calls its own, possibly older, copy. The goal's control is this shape |
| A separate `flowState.plugins` list for plugin dependencies, libraries in `dependencies` | Keeps npm's usual meaning of `dependencies`, but the author names each plugin dependency twice: once so `npm install` fetches it for tests, once for FSD |

## Analysis

2026-12-20 · watermark 2026-12-20 (issue filed) · **Right approach, with folds.**

1. **Reuse** — `reuse-review`: resolution, the multi-tree allow, the gate rule, the hook and the
   pulled-in mark each extend an existing piece; the registry client is genuinely new. See
   [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — VS Code keeps its manifest in `package.json`, bundles npm libraries at package
   time and installs `extensionDependencies` from its marketplace (D1). Node-hosted plugin systems
   that install with npm (Backstage, Strapi, Eleventy) run it as a normal install; npm's own
   answer to scripts is `--ignore-scripts` (D3). JetBrains installs
   required plugins by id. Grafana splits `plugin.json` from `package.json` (D1's loser).
   Obsidian has no dependencies. None solves version ranges between plugins (from memory).
3. **Other shapes** — bundle everything; a separate plugins list; nothing run at install (the
   first D3). All in *Considered and dropped*.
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
- **D3 reworked (12-20)** — Jake found the no-install rule annoying, since it also stopped a plugin
  being built and checked under a harness, and asked whether it was needed. It mostly wasn't: an
  enabled plugin already runs with the app's rights. D3 now installs libraries with npm, with a
  developer mode for your own folder, scripts off by default for others' plugins behind a card
  switch, and a safe-mode setting. Plugin dependencies moved to `peerDependencies` so `npm ci`
  doesn't copy them into the dependent.
- **peerDependencies confirmed (12-20)** — Jake confirmed: plugin dependencies on other plugins go
  in `peerDependencies`, and `dependencies` stays for libraries. The spec already said so;
  nothing else changed.

**Open: none.**

**Settled:** `peerDependencies` for plugin dependencies, `dependencies` for libraries (Jake,
12-20). Don't reopen.
