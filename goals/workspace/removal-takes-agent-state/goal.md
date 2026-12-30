# workspace › removing a worktree takes the agent state its harnesses kept for its path

**Issue:** FIX-2252

**Outcome:** Removing a worktree through the host (`host.remove`, `fsdev worktrees --remove`, or
the merged sweep) leaves no agent state Cursor or Claude Code kept for that path, never takes
another path's, and names what it couldn't take. The workspace package imports no vendor.

**Input:** `fixtures/input.json`: the models, the task, and the shape of a deep place (deep enough
that Cursor needs its short link). Held-out: the repository, the host root and the home every run
keeps its state under are made fresh each run, under a scratch `HOME`, never the account's.

**Signal:**

- **s:store-removed**: a seeded Cursor store for `<root>/s/a/b` (placed where the installed SDK's
  `getDefaultSdkStateRoot` names it), its agent's transcript, and its Claude Code transcript are
  gone after `host.remove`.
- **s:link-removed**: the deep worktree, removed through the real `fsdev worktrees --remove` under the
  scratch home, loses the store kept under its short link, and the link.
- **s:neighbour-kept**: `<root>/s/a-b`, which flattens to the same Cursor project folder, keeps
  its store and its transcript.
- **s:shared-named**: `<root>/s/shared`'s Claude Code folder also holds a transcript of
  `<root>/s-shared`, which flattens the same: the folder stays, with that transcript, and the
  removal names it in `leftBehind`.
- **s:worktrees-gone**, **s:cli**: each removed worktree is gone; the command exits 0.
- **cu:ran**, **cu:store-removed**, **cu:link-removed**, **cu:neighbour-kept**: a real one-turn
  Cursor run in a deep worktree writes `hello.txt` and a store under the short link; after
  removal the store, its agents' transcripts and the link are gone, and a neighbour's real run
  keeps its store.
- **cc:ran**, **cc:one-folder**, **cc:store-removed**, **cc:shared-named**, **cc:neighbour-kept**:
  real one-turn Claude Code runs in `cc/solo`, `cc/a/b` and `cc/a-b`. The last two share one
  project folder. Removing `solo` takes its folder; removing `a/b` keeps the shared folder, with
  `a-b`'s transcripts, and names it.

**Anti-game:** Read the folders on disk, never the hook's report alone. The store paths come from
the installed SDK, not a rule copied into the check. The real legs check the run wrote its file
and its store before removing anything.

**Model:** `cu` Cursor `composer-2.5`; `cc` Claude Code `claude-haiku-4-5`. `s` is model-free.

**Run:** `CURSOR_API_KEY=… CLAUDE_CODE_API_KEY=… pnpm tsx goals/workspace/removal-takes-agent-state/run.mts`
(`GOAL_LEGS=s` for the model-free leg alone).

**Controls:** each reddens exactly the legs named, and the run says so.

- `GOAL_CONTROL=no-hooks`: the host registers no removers (and the deep removal goes through the
  host, not the command). Fails **s:store-removed**, **s:link-removed**, **s:shared-named**,
  **cu:store-removed**, **cu:link-removed**, **cc:store-removed** and **cc:shared-named**. Today's
  `main` has no `onRemoved` and no removers, so the check can't import what it runs: it fails
  every leg.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-28 | 5a90ff42+ | composer-2.5, claude-haiku-4-5 | PASS | `s`, `cu`, `cc` green: real Cursor store under the short link, its transcripts and the link gone, neighbour kept; real Claude Code lone folder gone, the a/b + a-b folder kept and named. `no-hooks` reddened exactly its legs on `s` and on `cu,cc` |
