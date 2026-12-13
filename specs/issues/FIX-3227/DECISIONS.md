# FIX-3227 · Decisions

[Spec](SPEC.md) · **Decisions**

Two forks are open for the owner, each with a recommendation. Everything else was decided as
the implementer would, and is listed so nobody re-derives it.

## The tree

```mermaid
flowchart TD
  I["FIX-3227"] --> O1["Open 1 · git address only where the server is your own machine"]
  O1 -.->|"rejected"| X1a["any server fetches what the page names · reaches private hosts"]
  O1 -.->|"rejected"| X1b["pack only on the screen · no in-app git for testing"]
  I --> O2["Open 2 · the operator is the rule Settings uses"]
  O2 -.->|"rejected"| X2["a sign-in even on your own machine · the desktop needs a password"]
```

The two are recommendations, not yet decisions. Dashed edges are what each recommendation
turns down.

<a name="open-git"></a>
## Open 1 · Git address on the screen: fetched by any server, or only when the server is your own machine?

- **Plain terms.** To install from a git address, the Teammates server downloads code from an
  address typed into the page. From the terminal, the person typing and the machine downloading
  are the same. From a browser they need not be. A server on a network would fetch any address
  someone types. That includes machines inside its network that the outside can't reach, which is
  a way to probe them. It would use the git logins and SSH keys saved on that server, and it holds
  the whole download before any size limit applies. A pack file has none of these: its bytes come
  from the browser.
- **The trade-off.** *Pack only on the screen, in this first version* (git stays on the
  command line) has no exposure and is the cheapest slice. Its cost: no git address in the app
  for testing; you download the pack, or use the terminal. *Git on any server* is the most convenient and exposes every
  networked install. *Git only on your own machine*: the field shows only when the server listens
  on this computer alone and serves one person. That is read from how it was started, never from
  the request.
- **My recommendation: git only on your own machine.** The desktop app and `teammates start` get
  it. `teammates serve` and the Docker image get pack upload only. It gives Jake's testing loop
  git addresses and opens nothing on a server.
- **What would change my mind:** a plan to run Teammates for a team on a server where people
  paste git addresses. Then we first refuse private addresses and cap the clone's size, and widen.
- **What being wrong costs: the one-way door, so weigh this one.** Widening later adds a feature.
  Narrowing after a release takes one away from whoever relies on it. The recommendation is the
  side we can still move from.

![Open 1 trade-off: git only on your own machine, recommended, beside git on any server; decided by whether a server fetches an address a browser names](figures/open-git.svg)

It comes down to who chooses the address: on a server, a browser does, for the server.

<a name="open-operator"></a>
## Open 2 · Who counts as the operator: anyone at this computer, or only someone who signed in?

- **Plain terms.** Only the operator may use the screen: the one person Teammates' settings
  name. On a server for many, that is a full identity pinned in the server's configuration and
  checked against the sign-in. On your own machine with no password set, every request that
  reaches Teammates from this computer is you. Settings and keys work that way today. Installing
  is stronger than a setting: after the restart, the plugin's code runs as you. Another account
  on a shared computer can reach the same local port.
- **The trade-off.** *Keep the rule Settings uses* needs no password on your own machine, so the
  desktop app installs out of the box. *A sign-in for every install* protects a computer that
  several accounts share, and costs a password before the desktop can install anything.
- **My recommendation: keep the rule.** On your own machine, a request from this computer that
  is not from another site. On any server reached over the network, the signed-in operator
  (Teammates already refuses to listen there without a password). On a server for many, the
  pinned identity. Each comes from the server's own configuration and the sign-in, never from
  what the request says.
- **What would change my mind:** Teammates on computers where several people log in, such as
  shared lab machines or family Macs.
- **What being wrong costs: moderate, and rare.** Another account on your computer could install
  code that runs as you. A password for local installs can be added later without breaking
  anyone.

![Open 2 trade-off: keep the rule Settings uses, recommended, beside a sign-in for every install; decided by whether the desktop needs a password](figures/open-operator.svg)

It comes down to the desktop app: a sign-in for every install means a password before the first plugin.

<a name="decided-not-asked"></a>
## Decided, not asked

- **Restart, not reload: decided by epic ER-2.** ER-2 fixes every restart to the admin flow's
  `restart`, and a server can't unload a plugin it has loaded. A reload in place would also leave
  plugin changes outside ER-3's supervised restart, so the put-back could not cover them. Changes
  wait together; one approved restart applies them.
- **One apply path, named Apply, as the epic names it (ER-2).** *Stage* fetches or takes an
  upload into a staging folder in the app's data folder, which no start reads. *Preview* returns
  the files, the hash and what it replaces. The admin **Apply** action hands the staged folder to
  `addPlugin` as a local source, named by that hash; the hash is checked again and a mismatch is
  refused. A local source is taken only from Apply, never from the `add` command's string.
- **One preview slot per app folder.** A new preview replaces the staged folder before it, and
  each start sweeps orphaned staging folders. FIX-3161's Builder calls
  the same Apply on its own staged folder. One approved batch is one Apply, then one supervised
  restart.
- **Convergence point for "only the tree shown is enabled" (ER-1): `addPlugin`'s install,** which
  runs through the atomic replace of FIX-3237 (#6464). There is no second staging API. The `add`
  command, Apply and Turn on all pass through it, and it writes through `enablePlugin`. Turn on
  hashes the tree again at enable time, so nothing changes between the check and the enable.
- **Bytes, not paths.** A pack reaches the server only on the upload route. The desktop reads an
  opened or dropped file and posts its bytes. FIX-3156's spec hands the screen a path; that seam
  changes.
- **The host's configuration decides `principals` and whether the git field shows** (the
  folder's `principals`, the listen address), never the request (BP-031). A server for many
  refuses the user scope, as `add` does.
- **Upload, export and every action are refused cross-site** (the keys route's guard) and checked
  against the operator before anything is fetched or written.
- **Export archives the enabled tree as it is.** A tree that no longer hashes to its enable is
  refused, with that reason.
- **Off drops the enable; on shows the tree on disk and enables its hash; remove drops it, then
  deletes the folder.** Start already reads a dropped enable as "not enabled."
- **An enable records its source:** a git address with no credential, or the pack's file name.
  It is the screen's "comes from" and Export's address to copy.
- **The put-back (ER-3) comes from the restart parent's memory, never from disk.** Each time a
  child reports ready (the last good start), the parent copies the enable map and the settings
  text into its own memory. Apply runs later, in that serving child, so the copy is always taken
  before Apply's enable, never just before the restart. A requested restart fails when the child
  exits before ready, is killed by a signal, or misses a bounded readiness timeout. Then the
  parent restores its copy and starts one more child. It never restores from `last-good.*.json`
  or `trust.json`, because the new child can write both. Writes go back through the trust
  record's lock.
- **A caught failure goes to the parent too.** On a requested restart, the start's `catch` reports
  the failure to the parent and restores nothing; the parent restores from its copy. So a plugin
  that rewrites `last-good.*.json` and `trust.json` and then throws at import is undone from
  memory, like one that exits or hangs. FIX-3191's record is never a source for plugin enables;
  at most it serves a non-plugin settings failure.
- **One supervision path.** FIX-3156 (#6466) extends the same restart parent with a cooperative
  stop over the parent–child channel and a port report after listen. Whichever of the two lands
  second builds on the first.
- **The put-back restores enables, not trees** (the epic owner's call, ER-3 at `ed1c88fe`). A
  plugin replaced since the last good start comes back turned off and is named. **The cost:** a
  bad update leaves the plugin off instead of bringing back the version that worked, so the
  person installs that version again. Restoring the old hash onto the tree FIX-3237 keeps was
  argued for and not taken.
- **Settings follow FIX-3240's rule; enables don't.** A settings file is put back only while it
  still holds the text the failed start read. The enable map always comes back from the
  parent's copy: under FIX-3240's rule, a failing plugin that rewrote `trust.json` would keep its
  own enable.
- **A restored enable whose tree is gone is dropped, not restored.** If a batch removed plugin X
  and the restart then fails, X's folder no longer exists. The put-back drops X's enable and the
  page lists X as "removed, not restored", so the start never names a missing tree and the app
  still comes back up.
- **The screen and actions are the app kit's**, so every app on it gets them; Teammates mounts
  the page in Settings.
- **Every new admin action joins the non-operator suite** in `packages/app/test/admin.test.ts`
  (epic ER-4): upload, preview, Apply, on, off, remove and export, each refused for another user,
  the operator's `userId` in another org, and another tenant.
- **The one approve view (ER-8) lives in `@flow-state-dev/app/react`.** It takes `RunChanges`'
  data shape (files with added and removed counts, a patch loader), since app can't import the ui
  registry. An install is a diff with every file added, plus the hash, what it replaces, and that
  a `kit/` is code that runs as you. FIX-3161 passes a base tree and its patch loader to the same
  view, so it never builds a second one. The view lists every file (ER-8 is promised in full).
- **`PluginManager` reads the list `useAppSettings` already fetches** (`listPlugins`), and
  refreshes it once per change, not after every action, since each read hashes every plugin.
- **Implementer's calls, noted:** stage and preview share one materialize, inspect and hash
  pipeline over a pack or git, factored out of `add.ts`, not a fork of its clone or extract. Off,
  on and remove may be one action with a mode, or several over one writer.
- **An untrusted folder** lists its plugins and offers no install; the page names `init`.
- **No package install (ER-6); paths through `node:path` (ER-7).**

## Considered and dropped

| Alternative | Why not |
|---|---|
| The pack's bytes as an admin action's input | The store keeps every action input; the keys route exists for the same reason |
| The desktop hands the server a file path | The server would read a path a request names |
| Export through `packPlugin` | It rebuilds the kit in place, which changes the hash the plugin is enabled by |
| "Copy git address" through `sharePlugin` | An installed plugin has no `.git`; its address is the source recorded at install |
| Keep old copies of replaced plugins for rollback | A second copy of every plugin ever replaced, for a case the person fixes by installing again |
| Pause only the plugin that failed, as WordPress's recovery mode does | It suits a site whose admin signs in to a broken site. Teammates has one operator and a supervised restart, so putting back the whole last good start brings the app up with no extra mode |
| Import `RunChanges` from the ui registry | `@flow-state-dev/app` does not depend on it; the view takes its data shape instead |
| A Teammates-only screen | Every app on the kit needs it, and the desktop opens what the app kit serves |
| Put plugin enables in FIX-3191's on-disk last-good record | The new child can rewrite that record and `trust.json`, so a plugin could change what its own put-back restores. A child that dies or hangs never runs the start's `catch` either (Cursor's review on #6469) |
| Split `addPlugin` into its own preview and install calls | A second name for the job the epic calls Apply; FIX-3161 would then add a third |

## Analysis

2026-12-13 · watermark 2026-12-13 (the epic spec, #6469) · **Right approach, with changes.** Run
inline by the author, since this session has no sub-agent tool. Re-run it fresh before the gate.

1. **Reuse:** `addPlugin`, `packPlugin`, `enablePlugin`, the admin flow and the restart parent are
   extended; `PluginManager` and its view are the new pieces ([Builds on / Adds](SPEC.md#whats-already-here-and-the-debt)).
2. **Prior art** (from general knowledge, not searched): VS Code installs a `.vsix` from a file
   and restarts its extension host. WordPress's recovery mode pauses the one plugin that failed;
   see *Considered and dropped*. Open 1 rests on its own argument.
3. **Other shapes:** the screen shelling out to the CLI loses the hash tie and the operator check.
4. **New factors:** FIX-3237 (#6464, a blocker), FIX-3238 (done, #6463), FIX-3214 (a blocker),
   FIX-3240, FIX-3233, FIX-3245, FIX-3156 D3 (pack extension). None moves the direction.
5. **Necessity:** the desktop has no terminal, and Jake needs it to test.
6. **Ergonomics:** one screen; an app adds one element.
7. **Concerns:** the git field on servers. ER-3 and ER-8 ownership is settled by Jake's order
   decision.

| Finding | Changes the approach? | Disposition |
|---|---|---|
| Export through `packPlugin` disables the plugin it exports | Yes | Folded: no rebuild |
| Going first means restarting with no plugin undo | Yes | Folded: ER-3 owned here, from the parent's memory |
| The desktop's spec hands the screen a path | Yes | Folded: bytes; seam reported |

## How it got here

- **Draft** — framed as the terminal's install, export and manage on one screen; preview and
  install tied by the hash over the shipped `add`; the plugin rollback and the approve view taken
  from FIX-3161 because this goes first.
- **Review (Gitar)** — the rollback drops a restored enable whose tree a removal deleted, and
  reports it as "removed, not restored", because the batch remove-then-failed-restart had no rule.
- **Epic reconciliation (architect, #6469)** — the put-back moves from FIX-3191's on-disk record
  to the restart parent's in-memory copy at each ready, because the new child can rewrite the
  record. The apply path takes the epic's name, Apply. Ownership follows Jake's order decision
  (2026-12-13, about 22:06Z).

- **Independent analysis, Cursor, epic reorder (`ed1c88fe`)** — this issue owns ER-1, ER-2, ER-4
  besides ER-3 and ER-8; restart moved from a fork to decided under ER-2; the one approve view is
  placed in the app kit with `RunChanges`' shape; FIX-3214 and FIX-3237 became blockers.
- **Review (Gitar)** — a caught failure on a requested restart goes to the parent, which restores
  from its copy, because a plugin that rewrites both files and then throws would have had the
  child restore the poisoned record.

**Open: two** — [git address](#open-git), [operator](#open-operator).
