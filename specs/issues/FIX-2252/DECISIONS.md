# FIX-2252 · Decisions

[Spec](SPEC.md) · **Decisions**

No call here needs a sign-off. These are recorded so nobody re-derives them.

## The tree

```mermaid
flowchart TD
  I["FIX-2252"] --> A["a hook list on host.remove · vendors ship removers"]
  A -.->|"rejected · the workspace would import a vendor"| X1["the host knows each store"]
  I --> B["Cursor and Claude Code"]
  B -.->|"rejected · Codex keeps no state per path"| X2["Codex too"]
  I -.->|"deferred by FIX-2904 D2"| X3["idle and disk-cap removal"]
```

Solid edges are what the implementer builds. Dashed edges lost, and the label says why.

## Decided, not asked

- **One hook list on the host.** The host calls each registered hook with the removed path, after
  git has removed the worktree. A hook's failure is reported on the removal's result as left
  behind, never thrown: the worktree is already gone. The workspace imports no vendor (ER-5).
- **Each vendor ships its remover**, built with the same home the harness runs with. An app that
  offers the harness registers it: Kitchen Sink, Shift Manager, Teammates, the claude-code-style lab.
- **A folder is removed only when it provably belongs to the path.** Cursor's store is named by a
  hash of the exact path it saw, so the remover hashes both the path and its short link, through
  the SDK's own root, never a copied rule. Claude Code's folder name flattens `/` to `-`, so two
  paths can share one; the remover removes it only when the transcripts in it name the removed
  path as their working folder, and otherwise names it as left behind.
- **Claude Code is in.** The epic's D5 named only Cursor; Claude Code keeps one folder per path
  the same way (confirmed on this machine: `~/.claude/projects/-home-user`). Same hook, one more
  remover. Recorded as an epic amendment.
- **Order with FIX-2251:** stop processes, git removes, then these hooks.

## Analysis

**2026-11-28 · run inline by the spec-set author** (no sub-agent tool). **Verdict: right
approach, widened by one vendor.** Reuse: the remover and the short link are reused; the hook list
is the one addition. New since filing: FIX-2904 took the merged case, and the epic narrowed this
issue (D5). Other shapes: our own `LocalAgentStore` for Cursor, deferred by the issue. Unverified:
Cursor's store root in SDK 1.0.40, which the implementer reads first.

## How it got here

- **Filed (Oct 27)** as "when is a worktree stale"; Cursor's store added the same day.
- **Narrowed (Nov 28)** by epic D5. **Drafted (Nov 28)** in the epic's spec set, with Claude Code added.

**Open: none.**
