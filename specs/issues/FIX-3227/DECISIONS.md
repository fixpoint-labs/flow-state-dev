# FIX-3227 · Decisions

[Spec](SPEC.md) · **Decisions**

Three forks are open for the owner, each with a recommendation. Everything else was decided as
the implementer would, and is listed so nobody re-derives it.

## The tree

```mermaid
flowchart TD
  I["FIX-3227"] --> O1["Open 1 · git address only where the server is your own machine"]
  O1 -.->|"rejected"| X1a["any server fetches what the page names · reaches private hosts"]
  O1 -.->|"rejected"| X1b["pack files only · a download step on your own laptop"]
  I --> O2["Open 2 · the operator is the rule Settings uses"]
  O2 -.->|"rejected"| X2["a sign-in even on your own machine · the desktop needs a password"]
  I --> O3["Open 3 · restart after you approve it"]
  O3 -.->|"rejected"| X3["reload in place · loaded code can't be unloaded"]
```

The three are recommendations, not yet decisions. Dashed edges are what each recommendation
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
- **The trade-off.** *Pack files only, everywhere* has no exposure, but on your own laptop you
  download the pack first. *Git on any server* is the most convenient and exposes every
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

<a name="open-restart"></a>
## Open 3 · After a change: restart with your approval, or reload in place?

- **Plain terms.** A plugin adds code to the running server. To take it in, Teammates either
  restarts, which takes a few seconds while open pages reconnect, or loads the code into the live
  server.
- **The trade-off.** *Restart* is the button Settings already has, and the undo after a failed
  start works only on a restart. *Reload* has no gap, but the server can't unload code it has
  loaded. A plugin turned off or replaced keeps running until a restart anyway, and a broken one
  breaks the live server, with no undo.
- **My recommendation: restart, after you approve it.** Changes wait together, so one restart
  applies several. The screen says what waits.
- **What would change my mind:** the few seconds mattering in Jake's testing loop. Then we make
  the restart faster, not a reload.
- **What being wrong costs: low.** A reload can be added later beside the restart.

![Open 3 trade-off: restart after you approve it, recommended, beside reload in place; decided by the undo after a failed start](figures/open-restart.svg)

It comes down to the undo: only a restart can put the last good plugins back.

<a name="decided-not-asked"></a>
## Decided, not asked

- **One apply path, named Apply, as the epic names it (ER-2).** *Stage* fetches or takes an
  upload into a staging folder in the app's data folder, which no start reads. *Preview* returns
  the files, the hash and what it replaces. The admin **Apply** action hands the staged folder to
  `addPlugin` as a local source, named by that hash; the hash is checked again and a mismatch is
  refused. A local source is taken only from Apply, never from the `add` command's string. A
  staged folder is dropped after Apply, on the next stage, or at start. FIX-3161's Builder calls
  the same Apply on its own staged folder. One approved batch is one Apply, then one supervised
  restart.
- **Convergence point for "only the tree shown is enabled": `addPlugin`'s install.** The `add`
  command, Apply and Turn on all pass through it (with FIX-3237's staged swap), and it writes
  through `enablePlugin`.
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
  record's lock. FIX-3191's on-disk record still serves a failure the child catches itself.
- **One supervision path.** FIX-3156 (#6466) extends the same restart parent with a cooperative
  stop over the parent–child channel and a port report after listen. Whichever of the two lands
  second builds on the first.
- **The put-back restores enables, not trees** (confirmed by the epic owner). A plugin replaced
  since the last good start gets its old hash back. That hash no longer matches the tree on disk,
  so the plugin comes back off and the page names it. Keeping replaced trees would mean a copy of
  every plugin ever replaced.
- **A restored enable whose tree is gone is dropped, not restored.** If a batch removed plugin X
  and the restart then fails, X's folder no longer exists. The put-back drops X's enable and the
  page lists X as "removed, not restored", so the start never names a missing tree and the app
  still comes back up.
- **The screen and actions are the app kit's**, so every app on it gets them; Teammates mounts
  the page in Settings.
- **Every new admin action joins the non-operator suite** in `packages/app/test/admin.test.ts`
  (epic ER-4): upload, preview, Apply, on, off, remove and export, each refused for another user,
  the operator's `userId` in another org, and another tenant.
- **The approve view (ER-8) shows a tree with no base:** files, hash, what it replaces, and that
  a `kit/` is code that runs as you. FIX-3161 adds the base.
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
| A Teammates-only screen | Every app on the kit needs it, and the desktop opens what the app kit serves |
| Put plugin enables in FIX-3191's on-disk last-good record | The new child can rewrite that record and `trust.json`, so a plugin could change what its own put-back restores. A child that dies or hangs never runs the start's `catch` either (Cursor's review on #6469) |
| Split `addPlugin` into its own preview and install calls | A second name for the job the epic calls Apply; FIX-3161 would then add a third |

## Analysis

2026-12-13 · watermark 2026-12-13 (the epic spec, #6469) · **Right approach, with changes.** Run
inline by the author, since this session has no sub-agent tool. Re-run it fresh before the gate.

1. **Reuse:** `addPlugin`, `packPlugin`, `enablePlugin`, the admin flow and the restart parent are
   extended; `PluginsPage` is the one new piece ([Builds on / Adds](SPEC.md#whats-already-here-and-the-debt)).
2. **Prior art** (from general knowledge, not searched): VS Code installs a `.vsix` from a file
   and restarts its extension host. Jenkins and Grafana install from a URL for admins, and both
   have had server-side request forgery reports there. That shapes open 1.
3. **Other shapes:** the screen shelling out to the CLI loses the hash tie and the operator check.
4. **New factors:** FIX-3237, FIX-3238 (assumed landed), FIX-3156 D3 (pack extension). None moves
   the direction.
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

**Open: three** — [git address](#open-git), [operator](#open-operator), [restart](#open-restart).
