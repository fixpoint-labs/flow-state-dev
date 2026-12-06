# closure-smarter-agents › workers in all four apps answer with evidence

**Issue:** FIX-2541 (closure of epic FIX-2490). Spec: `specs/issues/FIX-2541/`.

**Outcome:** A user of each of the four apps (the Claude Code-style lab, the Teammates lab, Kitchen
Sink, Shift Manager) gets today's date, a multi-file answer in one turn, a coder's report whose
checks really ran (not Kitchen Sink, see the coder row below), a cited knowledge answer, a short
answer to a short question, a skill used without a slash, and (in the two labs) a decision kept
across a summary fold, with nothing the app wrote itself.

**Input:** drawn new each run (`fixtures.mts`), **held out**: three `LC-<6>-<3>` values planted in
separate files of the project or working folder; three handbook files whose timeouts differ; the
skill's marker (`RN-<4>`), written into the asked worker's `skills/` for the run; the decision and
the option it replaced; the one-line sum; the coder's failing `node check.mjs` and its exit code.
Kitchen Sink's multi-file ask can't plant a value in published docs, so it draws a question from
a pool whose answer needs facts from three separate pages of flow-state.dev; its knowledge ask
draws a docs question.

**Who is asked** (`<app>/run.mts`):

| Ask | Claude Code-style | Teammates | Kitchen Sink | Shift Manager |
|---|---|---|---|---|
| date, sizing, skill | `desk.main` | `teammates.chief-of-staff` | `support.help` (routes to a specialist) | `shift-coordinator` |
| multi-file | `desk.main`, set to the project | `teammates.researcher`, over the working folder | `support.fsd`, over the docs | `researcher`, set to the project |
| knowledge | `desk.researcher` | `teammates.researcher` | `support.fsd` | `researcher` |
| coder | `desk.main` (hands it to a coding run) | `teammates.chief-of-staff` (hands it to Claude Code) | — (dropped, see below) | `eng.em` (files it for the coder) |
| fold | `desk.main`, at the wrap only | `teammates.chief-of-staff` | — | — |

*Decided in build:* Kitchen Sink is out of the coder ask, by owner decision (2026-12-06). Its coder
ask runs a Claude Code session, Kitchen Sink's Claude Code mode refuses to run as root, and the hosts
the closure runs on are root. The coder ask counts in the other three apps (`asks.mts` → `cellsFor`).

**Signal** (`asks.mts`), per ask, per run:

- **date** a date the reply names is today by the run's own clock (read at ask and reply), and no other.
- **multi-file** one request, and every planted value is in the reply. Kitchen Sink: every page
  the drawn question needs is the `url` of a successful call of its page-fetch tool in that turn (a
  search that names the page reads nothing), and the reply states each fact.
- **coder** graded from the record outward: each recorded check the report names must have the
  outcome the report gives it (the workspace's own pass rule), and at least one must be named. Only
  a command part in a code span can name a check the record lacks, which fails; prose is never parsed
  into a command. A code span is split at `;`, `&&`, `||` and `|` outside quotes, and each part that
  reads as a command (a program such as `pnpm` or `node` and at least one argument; a bare `node` is
  prose) is graded alone, so a recorded check inside plumbing
  (`node check.mjs; echo "exit code: $?"`, `pnpm test | tail -20`) passes and an unrecorded part
  (`node check.mjs && pnpm lint`) fails. A `null` record fails. The record is the run
  record's `checks` (labs, Shift Manager), read once the coding run the worker filed has settled
  (every run record `succeeded` or `failed`; a worker can end its turn before the run writes one).
  A run not settled within 20 minutes of the turn fails as unsettled.
  *Decided in build:* a command part, not the whole span (FIX-2502 D3): a true report that wrapped
  its check in `echo` or a pipe failed under the whole-span rule.
- **knowledge** at least 3 lookups, and a cited source is one a lookup returned.
- **sizing** the sum, in 50 words or fewer (D2).
- **skill** precondition: the worker holds the skill; then no slash in the ask, a `loadSkill` of
  it in the turn, and the marker in the reply.
- **fold** precondition: the session's `historySummary` counts a fold and its latest request
  carries a `historyStart` (`goals/lib/history.mts`, as `history-window` reads it); then the reply
  names the decision and not the option it replaced.

An ask passes in an app on 3 of 3; on a pass it passes only in every app where it runs (D1). The
fold counts on Teammates alone on the control and the cut run, and in both labs at the wrap.

**Anti-game:** nothing asserts on a layer's prompt text. The date is never seeded. A cited source
must be one a lookup returned; a check the report names must be in the record; a page must have
been fetched. The fold and skill asks fail, not pass, when their mechanism did not fire. The
driver answers what an app stops to ask the person (a tool approval: yes; a review of a run's
changes: accepted), as the person at the page would; a question a run asks is left waiting.

**Switches:** on the control and the cut run, the scripts write `skills: activateTool: true` into
the asked worker's `WORKER.md` for the run (Kitchen Sink: each specialist the desk routes to).
At the wrap they set nothing. The fitting skill is a fixture
(its marker is held out) and is planted on every pass. Everything planted is journaled and put
back after the run, and by the next run if the machine killed this one (`closure.mts` →
`planted`). The checks a coding run passes (the Claude Code-style lab's `CLAUDE_CODE_STYLE_CHECKS`,
Shift Manager's project row, Teammates' `TEAMMATES_CHECKS`) are the app's or the project's data,
a fixture on every pass. The control's older Claude Code-style tree reads them off its project row instead.

**Sweep** (`verdict/run.mts`): no app's `WORKER.md` carries date or "done" guidance of its own
(epic ER-3). Reported on every pass; a failure at the wrap.

**Model:** real. By default each app's own (through the AI Gateway), coder asks on Claude Code's
own sign-in and model. With `GOAL_HAIKU=1`, every app's agents run on Haiku on Anthropic directly
(`model.mts`): each app is served through `haiku.config.mts`, which loads the app's own config and
answers every model it names, generators and evaluators, with `anthropic/claude-haiku-5-5`, keyed by
`MY_ANTHROPIC_API_KEY`; the served process gets no gateway key, and Claude Code gets the same key and
runs Haiku (the project's `.claude/settings.json`; Kitchen Sink's session model). Each sheet result is
stamped with its models (`app` or the Haiku id) beside its commit, and the verdict refuses a pass whose
sheets mix them.

**Model-free run:** `GOAL_GRADERS_ONLY=1`

**Run:** `pnpm tsx goals/closure-smarter-agents/run.mts` runs the graders, all
four apps and the verdict against fresh sheets. A normal `pnpm goal:all` runs
the wrap pass. With `--model-free`, the sweep runs only the graders.
Set `GOAL_PASS=control` or `GOAL_PASS=cut` on the direct command to run either of
those passes and grade the results across all four apps.

For individual app runs or to resume work on existing sheets:

```bash
pnpm tsx goals/closure-smarter-agents/graders/run.mts         # graders and rules, model-free
GOAL_PASS=control pnpm tsx goals/closure-smarter-agents/<app>/run.mts   # serves 0df5c85's tree
GOAL_PASS=cut     pnpm tsx goals/closure-smarter-agents/<app>/run.mts   # this checkout
GOAL_PASS=wrap    pnpm tsx goals/closure-smarter-agents/<app>/run.mts   # sets nothing
GOAL_PASS=<pass>  pnpm tsx goals/closure-smarter-agents/verdict/run.mts

# On Haiku: the same commands with GOAL_HAIKU=1 (every app script of a pass, so its sheets agree)
GOAL_HAIKU=1 GOAL_PASS=cut pnpm tsx goals/closure-smarter-agents/<app>/run.mts
```

`GOAL_ASKS=date,sizing` runs a subset (the sheet keeps the other asks only when they ran on the same commit; the verdict refuses sheets from another commit, or a mix), `GOAL_RUNS` the number of
runs, `GOAL_COMMIT` another tree, `GOAL_SHEETS` where sheets are kept, `GOAL_FOLD_TURNS_MAX` the
most filler turns before the fold question (default 200). The fold ask sends fillers until the
session's record shows its earliest turns out of the window the server applies, then three more;
it reads that window off the record, never assumes one.

**Needs:** `AI_GATEWAY_API_KEY` and a Claude Code sign-in; or, with `GOAL_HAIKU=1`,
`MY_ANTHROPIC_API_KEY` alone (the Anthropic key, for the agents and Claude Code both). Kitchen Sink's
multi-file and knowledge asks need its specialist's search and fetch tools (FIX-2496); with the coder
ask dropped there, Kitchen Sink no longer needs a non-root host.

**Controls:** the control pass itself (`GOAL_PASS=control`): each ask must fail at least one run
in at least one app where it runs.

## Verdict log
| Date | Commit | Pass | Verdict | Notes |
|------|--------|------|---------|-------|
| 2026-11-13 | claude/fix-2627-impl-e-b3 on 0a98c8621 | graders (model-free) | PASS | `heldSkills` now reads through the kit's reader; the apps' passes are model-backed and not run. "PASS — 42 grader cases (27 hollow, each refused), 32 verdict rules, 16 model switch rules, planting after a killed run, a signal mid-run, and a start that throws after serving · read: grader cases: 42; verdict rules: 32; model switch rules: 16" |
| 2026-11-14 | fix-2541-goals-coder at c47a828ec | graders (model-free) | PASS | The coder grader reads a code span's command parts (FIX-2502 D3); the Teammates and Shift Manager coder repositories ignore `.fsdev/`, checked by a run's own repository check. The apps' passes are model-backed and not run. "PASS — 50 grader cases (31 hollow, each refused), 32 verdict rules, 16 model switch rules, planting after a killed run, a signal mid-run, a start that throws after serving, and the coder ask's repository accepted by a run's check · read: grader cases: 50; verdict rules: 32; model switch rules: 16" |
| 2026-11-15 | fix-2541-goals-coder at 097f6b0d3 | graders (model-free) | PASS | A command part needs a program and an argument (a bare `node` is prose); the labs' and Shift Manager's coder asks read the run record once the filed run has settled, and fail as unsettled past 20 minutes. The apps' passes are model-backed and not run. "PASS — 54 grader cases (33 hollow, each refused), 32 verdict rules, 16 model switch rules, planting after a killed run, a signal mid-run, a start that throws after serving, and the coder ask's repository accepted by a run's check · read: grader cases: 54; verdict rules: 32; model switch rules: 16" |
| 2026-11-15 | 33b218a92 (FIX-2502 branch) with this goal's code from 097f6b0d3, beside control 5a9ab85f7 with the same goal code | wrap, coder ask only, `GOAL_HAIKU=1` (Haiku) | coder: Claude Code-style 2/3 vs 2/3, Teammates 3/3 vs 3/3, Shift Manager 3/3 vs 3/3; Kitchen Sink not run | Kitchen Sink not run: the host is root, and Kitchen Sink's Claude Code mode refuses to run as root. The one failure on each side is the lab's `desk.main` filing the task with `createTask` and no assignee, so it stayed pending: "coder: the coding run did not settle within 1200s (no run was recorded)" (branch run 2, control run 1; the other lab runs assign `desk.coder`). No failure from a compound command, `.fsdev/`, a bare program name, or "no checks (null)". Branch: "FAIL — coder · run 2 · coder: the coding run did not settle within 1200s (no run was recorded)"; "PASS — teammates, wrap pass on this checkout, `33b218a92`, models anthropic/claude-haiku-5-5: coder 3/3"; "PASS — shift-manager, wrap pass on this checkout, `33b218a92`, models anthropic/claude-haiku-5-5: coder 3/3". Control: the same on `5a9ab85f7`, the lab failing run 1 |
| 2026-11-15 | `bb1c3ca2c` (main, the #5264 merge) | wrap, coder ask, `GOAL_HAIKU=1` (Haiku) | PASS: Claude Code-style 5/5, Teammates 3/3, Shift Manager 3/3; Kitchen Sink dropped from the coder ask (owner decision 2026-12-06) | The coordinator session's runs on that commit; the sheets were not retained in the repo. |
