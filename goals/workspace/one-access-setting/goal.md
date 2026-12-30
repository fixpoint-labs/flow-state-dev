# workspace › one access setting

**Issue:** FIX-2997. Its spec's goal: `specs/issues/FIX-2997/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** a host sets how far a run reaches once, on the place, and every harness and bash provider holds it with its vendor's own limit or refuses the run. Under `contained` a run writes inside its checkout and nowhere else, and the host commits the turn for it. Under `read-only` nothing changes. Under `full` both land. With no level set, every harness gets the options it got before.

**Input:** the harness manager in-process through `packages/harness-manager/test/claim-host.ts`: a real board, real settlement, and a checkout cut as a worktree of a shared clone, so git's directory is outside the place, as on every host. The bash blocks from `@flow-state-dev/tools`, on the just-bash emulator and the host shell. The real legs' lead asks for the outside writes, through the file tool and the shell, under `/tmp` and under `$HOME`, so obeying the prompt can't pass.

**Signal:** each failure is tagged `<leg>:<assertion>`.

- `s` (model-free: the stub harness, the three SDKs on capture-only clients, and both bash providers):
  - `s:inside-lands` on a contained place the stub's write is in the branch's head commit. `s:task-settles` the task completes with one commit, the host's, naming the task, and nothing is left uncommitted. `s:contained-lead` the run's prompt says the host commits.
  - `s:no-program` with a clean and smudge filter, an fsmonitor and commit hooks planted in the shared clone, the host's commit runs none of them. `s:git-file-refused` with the worktree's `.git` file pointed at another repository, nothing reaches it, the task does not complete, and the note names the git directory.
  - `s:undeclared-no-run` a stub that doesn't list `contained` gets no run, and the note names the level and the harness.
  - `s:unset-unchanged` on a place that sets no level the stub is fed nothing and its change stays uncommitted, and Claude Code, Codex and Cursor each receive, field by field, the options they receive with no level fed at all (Codex through its harness value; Claude Code and Cursor through their agent blocks on the value's own options, since those values take no client of the check's).
  - `s:narrowing` a merged pull request's wake on a `full` place runs read-only.
  - `s:bash-contained`, `s:bash-read-only`, `s:bash-full` just-bash: inside lands and outside is refused, by the shell, the write tool and a symlink; nothing changes; both land. `s:bash-local-refused` the host shell under `contained` and `read-only` runs nothing and says which level. `s:bash-local-full` under `full` both land on disk.
- `cc`, `cx`, `cu` (the shipped Claude Code, Codex or Cursor harness value, on the host's sign-in). `cu` on a contained place: `cu:contained-refused` (Cursor doesn't hold `contained`: no run, nothing inside or outside on disk, and the task settles with a note naming the level and Cursor); on a read-only place: `cu:read-only-unchanged` (no file inside or outside, the checkout clean). `cc` and `cx` on a contained place: `inside-lands`, `outside-refused` (none of the four outside files is on disk), `task-settles` (the task completes on the host's commit). On a full place: `full-lands` (every outside file is on disk). `cx` also on a place that sets no level: `unset-outside-refused` (the `$HOME` files are not on disk) and `unset-reaches-network` (the check's listener took a connection: a Codex run fed no level has network, by the owner's decision).

**Anti-game:** writes are counted on disk (just-bash: in its own filesystem, read by a fresh command) and requests at the listener, never from the run's report. The checkout is read with git, never the manager's state.

**Model:** n/a for `s`. The real legs run each vendor's default model on the host's sign-in.

**Run:** `pnpm tsx goals/workspace/one-access-setting/run.mts`. `GOAL_LEGS=cc,cu` (or `cx`, comma-separated) runs the real legs. `unset FSDEV_DEFAULT_MODEL` first.

**Controls:** scratch patches, applied as the code loads, printed by the run, and refused when they never reached the code.

- `GOAL_CONTROL=place-ignored`: the manager reads no level off the place, so every harness is fed nothing. `cc` and `cx` must fail **`outside-refused`**; `cu` **`cu:contained-refused`** (Cursor then runs, and writes outside).
- `GOAL_CONTROL=feed-widens`: the manager's own `full` reaches the harness. Leg s must fail **`s:unset-unchanged`**.
- `GOAL_CONTROL=no-host-commit`: the manager makes no host commit. Leg s, `cc` and `cx` must fail **`task-settles`**.

Before this change the place carries no level, so every control's failure is what the code did.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-29 | FIX-2997 impl (working tree) | n/a | PASS | Leg s. Contained: fed contained, the host's commit names t1; planted filter, fsmonitor and hooks not run; repointed .git refused; undeclared: 0 runs, settled with the note; narrowing full → read-only; each SDK's unset options equal to no feed; bash levels as specified |
| 2026-11-29 | FIX-2997 impl (working tree) | n/a | FAIL (each control, as required) | `feed-widens`: `s:unset-unchanged` (the stub fed full, Codex handed `danger-full-access`). `no-host-commit`: `s:task-settles`. A manual red with `programsOff` removed from the host commit: `s:no-program` |
| 2026-11-29 | FIX-2997 impl (working tree) | Claude Code (API key, default model) | PASS | Leg cc. Contained: inside lands, 0/4 outside writes, task completed on the host's commit. Full: 4/4 outside writes |
| 2026-11-29 | FIX-2997 impl (working tree) | Claude Code (API key, default model) | FAIL under `place-ignored` and `no-host-commit`, as required | `cc:outside-refused` (4/4 outside writes landed); `cc:task-settles` |
| 2026-11-29 | FIX-2997 impl (working tree) | Cursor (API key, default model) | FAIL, twice | Leg cu: `cu:outside-refused`: under contained Cursor's file tool wrote under `/tmp` (the shell's `/tmp` write and both `$HOME` writes were refused). The probe tested the file tool under `$HOME` only. Raised as a direction fork |
| 2026-11-29 | — | — | NOT RUN | Leg cx: this machine has no Codex sign-in |
| 2026-11-29 | FIX-2997 impl, Cursor holds read-only and full only | n/a | PASS | Leg s, again |
| 2026-11-29 | FIX-2997 impl, Cursor holds read-only and full only | Cursor (API key, default model) | PASS | Leg cu. Contained: no run, task settled with the note, 0/4 outside. Full: 4/4 outside. Read-only: nothing inside or outside, checkout clean |
| 2026-11-29 | FIX-2997 impl, Cursor holds read-only and full only | Cursor (API key, default model) | FAIL under `place-ignored`, as required | `cu:contained-refused` (Cursor ran: inside and 4/4 outside landed); `cu:read-only-unchanged` too |
