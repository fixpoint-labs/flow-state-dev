# teammates-lab › the coder picked in Code with is the coder the task runs on

**Issue:** FIX-2879 (epic FIX-2876)

**Outcome:** In the Teammates lab, the coder a person picks in *Code with* is the coder their conversation's coding tasks run on. The pick travels with the message as a field the server stores, never as words in the message. It survives a reload. Naming another coder in words changes nothing. A task filed below the conversation reads the conversation's current pick. A write the server refuses stores nothing.

**Input:** `fixtures/input.json`: two wordings each of a change request, a second request, and a request that names Codex in words; one of each drawn per run. A copy of the lab's own workers with one line added (the researcher gets `delegates: all`, so a session below the conversation can file a task), served by `lab.config.mts`: the lab's host with every coding harness the scripted one (`cursor`, `codex`, `claude-code`), each listing two models and ending its answer with the harness id, model and access it ran with. Requests are taken as the user they are signed in as, so a second principal can post. **Held out:** no worker file or prompt names a harness.

**Signal:** `fsdev dev --app @flow-state-dev/teammates --config lab.config.mts` on a fresh store, driven over HTTP through the public client. Each coding task is read three ways: the stored task (`getTask`'s `input`), the run's record (the run session's `codingRun`) and the scripted coder's answer.

- **Refused:** a send whose `fields` name a server-written field, an undeclared field, a value that doesn't parse, a harness that isn't filled, or a model its harness didn't list is not taken, and the session holds neither a pick nor the line. A second principal's post on this session answers what an unknown session id answers, and stores nothing.
- **Pick:** a send with `codeWith` Codex and its non-default model, read from the harnesses flow's model list, files one coding task. All three reads name Codex and that model. The stored message is the line typed, with no `Coding harness:` text. In at least 2 runs of 3.
- **Reload:** a fresh client reads the same `codeWith` off the session. A second send with no fields files only tasks that run on it.
- **Words:** with Claude Code picked (`setSessionFields`), a request that names Codex in words runs nothing on Codex. Any task it files runs on Claude Code. In 3 runs of 3.
- **Filed task:** with Cursor picked, Lead's board files a task for the researcher. A coding task filed on the researcher's task session runs on Cursor. The person moves *Code with* to Codex, and the next coding task filed there runs on Codex.

**Not graded here:** the spec's **No person** signal (a routine fired in the conversation files on its pick) and **Delegated** signal (a plan run's filings stay plan runs on the parent's harness), with its `drop-ancestry` control. The lab's scripted coders are not plan harnesses and make no board calls, and a routine fires on the served app's own clock. Their seams are covered by `packages/workforce/test/session-fields-hand-over.test.ts` and `packages/harness-manager/test/code-with.spec.ts`.

**Anti-game:** Graded on the stored task, the run record and the scripted report. Never Lead's reply, the picker, or a stubbed board. The model picked is the harness's non-default one, so a task that names it was told to. **Filed task** files through the board action a screen uses, so it turns on no model.

**Model:** real: `openai/gpt-6-luna` (the lab's default) for Lead. The coders are scripted.

**Shared:** the lab's boot is `goals/teammates-lab/lab.mts`.

**Run:** `pnpm tsx goals/teammates-lab/code-with-reaches-the-task/run.mts`. It needs `AI_GATEWAY_API_KEY` and the lab's pages built (`pnpm --filter @flow-state-dev/teammates build`). `GOAL_RUNS` sets the run count (default 3).

**Controls:** on the same command:

- `GOAL_CONTROL=text-line`: the driver sends the composer's old line (`Coding harness: codex` under the message) and no `fields`. **Pick** and **Reload** must FAIL.
- `GOAL_CONTROL=no-fill`: the filler's read of the conversation's pick is patched to read nothing. **Pick** must FAIL, and so must **Filed task**'s second filing.
- `GOAL_CONTROL=use-carried`: the filler is patched to read the filing session's own copy of `codeWith`. **Filed task** must FAIL.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-06 | b4ba8a8d + the Teammates half, pre-commit, before the lab wrote its worker inventory | openai/gpt-6-luna (Lead); scripted coders | FAIL | The incident this goal found: the send that carries the pick was refused before anything was sent, `The door of "agent" takes no fields`. The workforce client sends turn fields only to a door the worker inventory lists, and the lab wrote no inventory |
| 2026-12-06 | b4ba8a8d + the Teammates half, pre-commit | openai/gpt-6-luna (Lead); scripted coders | control `text-line`: FAIL as required (1 run) | **Pick**: the task ran on `cursor`/`cursor-m1` and the stored message carries the `Coding harness:` line. **Reload**: a fresh client reads no pick, and the second task ran on `cursor` |
| 2026-12-06 | same | same | control `no-fill`: FAIL as required (1 run) | **Pick**, **Reload**, **Words** and **Filed task**'s second filing: every task stored and ran `cursor`, whatever the conversation held |
| 2026-12-06 | same | same | control `use-carried`: FAIL as required (1 run) | **Filed task** alone: after the pick moved to Codex, the filing below still ran `cursor`. Refused, Pick, Reload and Words passed |
| 2026-12-06 | same | same | PASS, 3 runs | Pick in 3 of 3: stored, record and report all `codex`/`codex-m2`. Reload read the same pick; its one task ran on it. Words: Lead filed nothing in any run when Codex was named in words, so nothing ran on Codex, and the leg's second half (a task it files runs on Claude Code) graded no task. Filed task: `cursor`, then `codex`. **No person** and **Delegated** are not graded here (see above) |
