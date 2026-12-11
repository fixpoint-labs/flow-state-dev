# harness-manager › an answered run continues the coding session that asked

**Issue:** LAB-154

**Outcome:** A supervised coding run asks a question and stops; its task is held on the question. A
person answers it, as the Inbox does. The next run, on the same attempt, picks up **the same
conversation** — not a new one told what was answered. What that buys is everything
the first run had in its head: what it had already read, what it had already tried, and why it
asked.

**Input:** `fixtures/input.json` — the issue and phase the row is seeded under, and the shape of
the two prompts. The **fact the proof turns on is generated per run**, not held in the fixture: a
value baked into a file could be one a model had seen before.

**Signal:**

1. The first run's task is held on its question, and its run row carries a **harness session id**.
2. After the answer through the board's `updateTask` action, the answer's run row carries the **same
   session id**.
3. The **fact file exists in the run's own checkout and holds the generated fact** — which the
   answer's run was never told, in any form.
4. The board row for the issue-phase settles **`completed`** on **the first run**, read through the
   flow's `status` action: the answer spent no attempt.

Signals 2 and 3 are one claim from two sides. The id says the vendor resumed the conversation; the
file says the conversation actually carried the knowledge. Either alone is weaker than it looks —
an id can be recorded without being honoured, and a file can be written by a model that guessed.

**Signal 2 can be vacuous, and it was on the first real run of this check.** Where the Agent SDK is
itself invoked from inside a Claude Code session, it reports the *ambient* session id: two unrelated
runs with no resume between them report the same id, so "the ids match" is true whether or not
anything resumed. Measured, not assumed. **Signal 3 is the one that discriminates** — the same
measurement showed the two runs are conversationally isolated (an unresumed run asked for the fact
answers `NONE`), so a run that produces the fact did carry it across. Read signal 2 as corroboration
where the ids are per-run, and never as the proof on its own.

**Anti-game:** The answer's run's prompt must contain **neither the fact nor the session id**, and the
check asserts that on the prompt string it built, before the run. The operator's answer must not
contain the fact either — it is the answer to a different question. Nothing may read the vendor's
session store or transcript.

**The fact must also not be reachable on disk.** Both runs share one checkout and the answer's run can
read it, so before answering, the check sweeps the whole checkout for the fact and fails if the first run
left a copy anywhere. Without that sweep, "the answer's run wrote the fact" is satisfied by a stray scratch
file as easily as by a continued conversation, and the instruction telling the first run not to write it
down is not evidence that it obeyed.

The prompt-based carry-forward the manager used to have is retired, and that is what makes this
check able to fail: while the prompt named the previous session, a run told the fact in the first run
still had it in the answer's run's prompt fold, so "resume worked" and "the model was told the answer"
were indistinguishable.

**What this establishes, and what it does not.** It establishes that a real Claude Code session,
resumed by id on the background path, still holds what the first run learned — end to end
through a real board, a real hand-off, a real checkout. It does **not** establish anything about a
second harness: Codex's resume is LAB-153's, and the two-harness proof is LAB-141's. It does not
establish that the vendor will resume a session of arbitrary age; the two runs here are seconds
apart. And where the session ids are ambient (above), it does not establish that the *recorded id*
is the one that was honoured — only that the knowledge crossed.

**Model:** real — Claude Code's own, through the Agent SDK.

**Run:** `pnpm tsx goals/harness-manager/answered-run-continues-its-session/run.mts`

Requires a real Claude Code Agent SDK and `GOAL_HARNESS_REPO` pointing at a clone the check may
cut worktrees from. It needs no ignore rule of its own: a run writes the question it needs
answered under `.flow-state/data/harness-manager/` inside its own checkout, and the host writes
the rule that keeps it out of a commit into the repository's `info/exclude`. This check needs no `gh`: its done-condition is the fact file, not a
pull request.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-10-28 | c194740c4 | Claude Code (Agent SDK) | PASS | First run on `goals/harness-manager/host.mts` after the conductor lab was deleted. Row `completed` after 1 attempt; fact file in the run's checkout held the generated fact; 2 prompts built. Run from inside a Claude Code session, so both run rows report the ambient session id: signal 2 is corroboration only, signal 3 carries the proof. |
