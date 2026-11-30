# workspace › it keeps a worktree's process running until it is stopped or the worktree is removed

**Issue:** FIX-2251

**Outcome:** A dev server started for a worktree keeps running after the turn or command that
asked for it ends, and after the host restarts. `fsdev worktrees` lists what runs where, `--stop`
ends it, and removing the worktree ends it first, even a server that ignores SIGTERM. One named
user's session works in the live checkout; every other user gets a worktree, and the live
checkout and the preview never hold the primary at once.

**Input:** `fixtures/input.json`: the declared process's name, four branch names, and two user
ids. Held-out: the repository, the host root and the servers are made fresh each run, and other
names pass too. The declared command is a tiny HTTP server that answers with its own process id;
the one in the removed worktree ignores SIGTERM.

**Signal:**

- **outlives-turn**: `fsdev worktrees <root> --serve <dir> --name <name>` runs in a process of its
  own and exits 0; after it has ended, the port it printed answers, and the server's process group
  has a running member.
- **after-restart**: a host built fresh on the root lists the live server's port and not the port
  of a server killed behind its back; the live port still answers with the same pid.
- **listing**: the real `fsdev worktrees <root>` prints the process under its worktree, with its
  port and log.
- **stop**: `--stop` exits 0, the port no longer answers, and no member of the group runs.
- **stopped-before-removal**: the port answers just before `fsdev worktrees --remove`; after it,
  the worktree is gone, the port is closed, and no member of the group runs, though the server
  ignores SIGTERM.
- **live-in-checkout**: the named user's Kitchen Sink session works in the checkout itself.
- **other-user-worktree**: another user's session gets a worktree under the host's root, and the
  checkout's status and HEAD are unchanged.
- **preview-refused-while-held**: while the live session holds the checkout in use, the real
  `fsdev worktrees --preview` is refused `checkout-in-use` and the checkout stays on its branch.
- **live-refused-on-preview**: with the checkout on `preview/<user>`, the live session is refused
  `preview-on`.

**Anti-game:** Never the registry's answer: every leg probes the port, and the process group in the
process table (`ps`), from the pid the server itself reports. The host's listing is only compared
against those. Don't stop the stubborn server with SIGTERM alone: it ignores it, so only the host's
SIGKILL ends it.

**Model:** n/a (model-free: git, the host, the real `fsdev` command and a tiny HTTP server)

**Run:** `pnpm tsx goals/workspace/host-owned-process/run.mts`

**Controls:**

- `GOAL_CONTROL=no-stop`: removal skips the stop (git removes the worktree, as it did before).
  Must FAIL **stopped-before-removal**, and nothing else.

Today's `main` has no `--serve` and no host processes, so the check can't import what it runs;
in spirit it fails at **outlives-turn**.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-28 | 5a90ff42+ | n/a | PASS | The server outlived its serving command; a fresh host listed the live one and dropped the killed one; `--stop` and removal closed the port and left no running member of the group (the stubborn one too); the live user works in the checkout, another user in a worktree; the preview refused while held, the live session refused on the preview. `no-stop` reddened exactly stopped-before-removal |
