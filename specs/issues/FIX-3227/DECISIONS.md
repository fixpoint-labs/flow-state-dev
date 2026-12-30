# FIX-3227 · Decisions

[Spec](SPEC.md) · **Decisions**

Both forks the spec put to the owner are decided, each as recommended (Jake, when he queued the spec
in #6472), and b′ (Jake, 2026-12-14) is added under the operator one. The rest is decided below.

## The tree

```mermaid
flowchart TD
  I["FIX-3227"] --> O1["Decided 1 · git only where the server is your own machine"]
  O1 -.->|"rejected"| X1a["any server fetches what the page names · reaches private hosts"]
  O1 -.->|"rejected"| X1b["pack only on the screen · no in-app git for testing"]
  I --> O2["Decided 2 · a secret made at each start"]
  O2 -.->|"rejected"| X2["anyone at this computer · other local accounts"]
```

Both were recommendations, and both were taken. Dashed edges are what each turns down.

<a name="open-git"></a>
## Decided 1 · Git address on the screen: fetched by any server, or only when the server is your own machine?

**Decided as recommended** by Jake, when he queued the spec in #6472: a git source only where the
server is your own machine (loopback, single principal, `TEAMMATES_TRUST_PROXY` off), enforced on
the action.

- **Plain terms.** Installing from git makes the Teammates server download code from an address
  typed into the page. A server on a network would fetch any address someone types: machines
  inside its network the outside can't reach, with that server's git logins and SSH keys. A pack
  file has none of this; its bytes come from the browser.
- **The trade-off.** *Pack only on the screen*, git staying on the command line: no exposure, but
  no git in the app for testing. *Git on any server*: easy, and every networked install is
  exposed. *Git only on your own machine*: the server must listen on this computer only, serve one
  person, and not trust a proxy (`TEAMMATES_TRUST_PROXY` off).
- **My recommendation: git only on your own machine, enforced on the action.** Stage refuses a
  git source unless that test holds, the same test that shows the field. The desktop app and
  `teammates start` pass it; `teammates serve` and Docker do not.
- **What would change my mind:** a team server where people paste git addresses. Refusing
  private addresses comes first, then it widens. The clone's byte cap ships either way.
- **What being wrong costs: the one-way door.** Widening later adds a feature; narrowing after a
  release takes one away.

![Open 1 trade-off: git only on your own machine, recommended, beside git on any server and pack only on the screen; decided by who chooses the address](figures/open-git.svg)

It comes down to who chooses the address: on a server, a browser does, for the server.

<a name="open-operator"></a>
## Decided 2 · Security: on your own machine, anyone at this computer, or whoever holds a secret made at each start?

**Decided as recommended** by Jake, when he queued the spec in #6472: a secret made at each start.

**b′** (Jake, 2026-12-14): a host running the framework's development-default resolver (the one
that trusts the body's `userId`) refuses restart and every plugin action; the admin views and
settings saves keep working as today. The rule keys on which resolver the host runs, not on
whether sign-in is on: a host with a configured resolver requires the start secret on those
actions, signed in or not.

**This is a security trade-off.**

- **Plain terms.** Any account on your computer can reach Teammates' local port. Today Settings
  treats every request from this computer as you. Installing a plugin is stronger than a
  setting: after the restart its code runs as you, with your keys. With a *per-start secret*,
  the server makes a random secret each time it starts and writes it to a file only your account
  can read. The desktop app holds it. `teammates start` puts it in the address it opens or
  prints, as Jupyter does, and the page keeps it for the session. You never type it.
- **The trade-off.** The secret stops other accounts and local scripts. Its cost: the address
  carries the secret until the next start, and a bookmark without it must be reopened from
  `teammates start` or the desktop. *Anyone at this computer* has nothing to carry, and any local
  account can install code that runs as you.
- **My recommendation: the per-start secret,** required on upload, stage, preview, Apply, on,
  off, remove, export and restart, even with no password set. On a networked server the
  signed-in operator applies; on a server for many, the pinned identity. Never from the request.
- **What would change my mind:** the secret in the address breaking a workflow you rely on. Then
  a password for local installs, not the old rule.
- **What being wrong costs: high and silent one way, low the other.** Under the old rule another
  account runs code as you, unseen. Under the secret, someone reopens a tab.

![Open 2 trade-off: a secret made at each start, recommended, beside anyone at this computer; decided by another account on the same computer](figures/open-operator.svg)

It comes down to another account on your computer: the secret refuses it; the old rule lets it in.

<a name="put-back"></a>
## The put-back (ER-3)

- **Two copies, taken at different times.** The restart parent copies the **enable map** each
  time a child reports ready, so that copy always predates Apply's enable. It copies **every
  settings file** after the old child exits, before the new child exists. The old child was the
  last good one, so its files are the operator's intended state: every save it accepted, one
  made after the restart was asked for included. The new child can't have written yet. Only the
  failing new child's writes are undone.
- **Failure.** A requested restart fails on an exit before ready, a signal, a missed readiness
  timeout, or a throw the child catches: the child reports it and restores nothing.
- **Timeout.** The parent signals the child, waits until it has exited, then writes its copy,
  then starts the next child. A child that keeps rewriting `trust.json` can't outrun the write.
- **Restore.** Every settings file comes back from its copy, through the trust record's lock. The
  allow file is copied whole at the same point as the settings (after the old child exits, before
  the new child exists) and comes back as it stood then: each folder's trust, its confirmed values
  and its enables, and no folder entry that copy lacks, so a grant the failing child wrote is gone
  and an entry it deleted comes back. The exception is this app's own enables, which come back as
  they stood at the last ready (filtered by tree hash), so Apply's enable is dropped. A grant
  another process wrote before the new child started is kept. Never from `last-good.*.json` or
  `trust.json` as the child left them.
  FIX-3240's skip does not apply here: a file the failing child rewrote is not an edit to keep.
  The page names every settings file it restored.
- **Enables, not trees** (ER-3 at `ed1c88fe`). A plugin replaced since the last good start comes
  back off and is named; one whose tree is gone is dropped and named "removed, not restored".
  **Cost:** a bad update leaves the plugin off rather than restoring the version that worked.

## Decided, not asked

- **Restart, not reload (ER-2).** Every restart is the admin flow's `restart`, a server can't
  unload a loaded plugin, and a reload would leave plugin changes outside ER-3's supervised
  restart.
- **One Apply (ER-2).** Stage fetches or uploads into a staging folder no start reads; preview
  shows it and its hash; Apply hands it to `addPlugin` as a local source named by that hash, and
  a mismatch is refused. Only Apply passes a local source. One preview slot per app folder; each
  start sweeps orphans.
- **ER-1's convergence point: `addPlugin`'s install,** through FIX-3237's atomic replace (#6464).
  The command, Apply and Turn on pass through it; Turn on hashes again at enable time.
- **One byte cap on every source.** A pack arrives only on the upload route, which stops reading
  at `PLUGIN_MAX_BYTES` and deletes the partial file. The desktop posts a file's bytes. The git
  path that ships, on your own machine, gets the same cap before objects are written. Refusing
  private addresses is the only precondition left for widening git beyond your own machine.
- **From the host, never the request (BP-031):** `principals`, the listen address and the proxy
  setting. Every action is refused cross-site and checked against the operator (ER-4) before
  anything is fetched or written.
- **Export archives the enabled tree as is,** and refuses one that no longer matches its enable.
- **Off drops the enable; on re-shows and enables the hash; remove drops it, then deletes.** One
  action with a mode or several over one writer is the implementer's call.
- **An enable records its source** (a git address without credential, or the pack's name).
- **The one approve view (ER-8)** lives in `@flow-state-dev/app/react` with `RunChanges`' data
  shape. An install is every file added. FIX-3161 passes a base to the same view.
- **`PluginManager` reads `useAppSettings`' list** and refreshes once per change.
- **One supervision path** with FIX-3156 (#6466): whichever lands second builds on the first.
- **Untrusted folders** list plugins and offer no install. No package install (ER-6).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Pack bytes as an action input | The store keeps action inputs |
| The desktop hands a file path | The server would read a path a request names |
| Export through `packPlugin` | Its rebuild changes the enabled hash |
| Enables in FIX-3191's on-disk record | The child being undone can rewrite it |
| Pause only the failed plugin, as WordPress recovery mode does | Suits a site an admin signs in to; one operator and a supervised restart need no extra mode |
| Import `RunChanges` | app doesn't depend on the ui registry |

## Analysis

2026-12-13 · watermark 2026-12-13 (#6469) · **Right approach, with changes.** Run inline (no
sub-agent tool); an independent analysis and Cursor's security review followed and are folded.
Reuse: `addPlugin`, `packPlugin`, `enablePlugin`, the admin flow and the restart parent are
extended. Prior art: VS Code installs a `.vsix` from a file and restarts its host. Concerns: the
git field and the local operator rule, then Open 1 and Open 2, since decided as recommended.

## How it got here

- **Draft** — the terminal's install, export and manage on one screen, over the shipped `add`.
- **Reviews** — the put-back moved to the restart parent's memory; the apply path took the epic's
  name; restart became decided; the local operator rule became a per-start secret after Cursor's
  security review.

**Open: none.** Decided as recommended: [git address](#open-git), [operator](#open-operator), with b′.
