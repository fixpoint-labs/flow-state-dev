# FIX-2251 · Decisions

[Spec](SPEC.md) · **Decisions**

One call shapes this issue. The rest are recorded so the implementer doesn't re-derive them.

## The tree

```mermaid
flowchart TD
  I["FIX-2251"] --> D1["D1 · the app or fsdev starts it, by a declared name"]
  D1 -.->|"rejected · a new tool path per vendor"| X1["the run asks through a host tool"]
  I -.->|"rejected by FIX-2905 D1"| X2["a preview server per worktree"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The app or `fsdev` starts a worktree's process by a name the app declares; a run does not start one

**Plain terms.** The issue says "a session asks the host to start a named process". A harness run
has no way to ask the host anything: its feeds carry a folder, a session, a model and an access
level (`HarnessFeeds`), and no tool.

| | |
|---|---|
| **Instead of** | The run asks, through a host tool every harness is given |
| **Because** | That is a new tool path per vendor: MCP for Claude Code and Codex, custom tools for Cursor, which FIX-2900's read-only strips. A contained run (FIX-2997) would start processes outside its own sandbox |
| **Locks in** | The app declares what may run in a worktree. A user starts one from the app or the CLI, or the app starts one when it hands out a worktree. The run's brief names what runs there and its address |

![D1: the app or fsdev, by a declared name, chosen, beside the run through a tool every harness gets. Decides it: harnesses have no host tool. Price: a run waits for a server to be started. Flips if runs keep needing servers nobody declared](figures/d1-who-starts.svg)

It comes down to the missing host tool: asking would mean one new path per harness.

**What would change my mind:** runs keep needing servers nobody declared. Then a host-tool feed
earns its cost.

**What being wrong costs: low.** A run waits for a start it could have made.

## Decided, not asked

- **The registry is the host's**, kept on disk under the host's root so a restart and `fsdev` see
  it. A record names the place, the name, the process group, the port and the log. A restart
  keeps a record whose process is still the one it started, and drops the rest.
- **Removal order** (with FIX-2252): the in-use check, then stop this worktree's processes
  (SIGTERM, then SIGKILL), then git removes the worktree, then the vendor hooks FIX-2252 adds.
  The stop is the host's own step, not one of those hooks.
- **A process runs with the host's trust**, not under the place's access level (FIX-2997), from a
  command the app declared or a user typed. Its environment is the host's child environment
  plus the names the declaration passes, never the server's whole environment.
- **The port** is free, picked by the host, and given to the command as `PORT`.
- **The live checkout** is opt-in on the project's checkout mapping (FIX-1906) and on Kitchen
  Sink's worktree helper. The opt-in names the one user allowed into it, read from the server-set
  identity (BP-031); every other user in the org and tenant still gets a worktree. It takes the
  in-use lock on the checkout, which stays a mutex, not the access check. FIX-2905's preview build
  refuses while it is held, and the session refuses while the checkout is on the preview branch.
  `host.remove` refuses a live checkout.
- **No preview server.** FIX-2905 D1 chose one preview, served by the app already running.

## Analysis

**2026-11-28 · run inline by the spec-set author** (no sub-agent tool). **Verdict: right
approach, narrowed.** Reuse: the stop helper and the in-use lock are reused; the registry is the
one new piece. New since filing: FIX-2905 D1 took the preview, **folded** by dropping the preview
server and amending the epic's seam. Other shapes: a fixed preview folder symlinked to a worktree,
rejected in the issue (watchers, caches). Should it exist: yes, ER-6 needs the registry.

## How it got here

- **Filed (Oct 27)** with two parts and the preview server as the first process.
- **Drafted (Nov 28)** in the epic's spec set: the preview server dropped for FIX-2905 D1; D1 decided.

**Open: none.**
