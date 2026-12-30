# workstation-lab › a folder's worker joins the team

**Issue:** FIX-3207
**Outcome:** Workstation's team is its built-in workers plus every worker and enabled plugin in the person's `~/.flow-state/` and in the folder's `.flow-state/` once that folder is trusted, read at each start. The built-in workers, and the two privileges the host gives by worker, stay the package's.
**Input:** The real `flow-state` command over temp repositories, with a temp `HOME`. A trusted repository (`flow-state init --trust`) gets `teams/teammates/workers/proofreader/WORKER.md` in its `.flow-state/workforce/`; the user scope gets `org/workers/scribe/WORKER.md`; the fixture plugin (`fixture/plugin/`: a kit whose flow answers with its `greeting` setting, and a `scout` worker) is packed and added to the user scope through the exported `packPlugin` and `addPlugin` (`fixture/driver.mts`), and the user's `settings.json` saves `plugins.team-extras.greeting`. A second repository is never trusted and holds one worker. No model is called.
**Signal:** Read from the running app through the public client, and from its stderr.
- `a:folder`: after the start, the roster lists `teammates.proofreader`, and a session opens on it.
- `b:user`: the roster lists `scribe`.
- `c:plugin`: the roster lists the plugin's `scout`, and the plugin's `team-extras` flow answers with the greeting saved under `plugins.team-extras`.
- `d:untrusted`: on the untrusted repository its worker is absent, `scribe` is present, and the install report names its `.flow-state/` as not trusted.
- `e:reserved`: each stops `flow-state start`, which exits naming the file: a folder `chief-of-staff/WORKER.md` (the built-in that holds `delegates: all` and the reviewers' tool); a `coder/WORKER.md` in both the user and the folder scope (the folder's is named); a worker under a new name that declares `mixins.githubReviewers`.
**Anti-game:** The roster and the plugin's answer come from the served app, never from a reader's return. The plugin goes in through the real `add`, never by writing into `plugins/` by hand.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/workstation-lab/a-folder-worker-joins-the-team/run.mts`
**Controls:** each patches the code as the app loads it (`goals/lib/module-patch`).
- `GOAL_CONTROL=no-folders`: the start hook hands Workforce no folders, as on `main`. Must fail `a:folder`, `b:user` and `c:plugin`; `d:report` and `e:reserved` go red with them (no folder is read, so none is reported and no folder claim is met).
- `GOAL_CONTROL=no-reserve`: the reservation check is skipped. Must fail `e:reserved`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-13 | fix/FIX-3207 @ 88b29ac (on #6411 @ 1382701) | n/a | PASS | a,b,c: roster has `teammates.proofreader`, `scribe`, `scout`; a session opens on proofreader; the plugin's flow answers with its saved greeting. d: the untrusted folder's worker absent, `scribe` present, report names it. e: three refusals, each naming its file |
| 2026-12-13 | fix/FIX-3207 @ 88e24be | n/a | FAIL (expected) | `no-folders`: a, b, c, d:report and e fail; only the built-in team loads |
| 2026-12-13 | fix/FIX-3207 @ 88e24be | n/a | FAIL (expected) | `no-reserve`: e fails; the auditor that declares `githubReviewers` starts and joins the roster; a built-in's name falls to the engine's code-and-file refusal, which names neither the full file path nor the reservation |
