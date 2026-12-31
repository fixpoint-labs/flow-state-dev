# kits › an app without github() gets no GitHub code

**Issue:** FIX-3482
**Outcome:** An app gets GitHub by installing `@flow-state-dev/github` and listing `github()`, and an app that doesn't has none of it. An app that used GitHub inside workforce is told what to install.
**Input:** The packages, packed as a release packs them and npm-installed into an empty folder outside the repository: first what `@flow-state-dev/engine` and `@flow-state-dev/workforce` need, then `@flow-state-dev/github` beside them. `fixture/app.mjs` runs there on plain node: a worker flow, the webhook transport, and one signed GitHub review of acme/api#412. The review's comment holds an id drawn per run. Also valid: any other worker flow or event.
**Signal:**
- `a:packages`: npm lists neither `@flow-state-dev/github` nor `@flow-state-dev/workstreams`. `a:calls`: no file of the installed workforce names `api.github.com`.
- `b:starts`, `b:serves`, `b:address`: the app starts, serves its worker flow, and answers the signed review with 404.
- `d:names`: `workforce({ github })` is refused, and the message says to install `@flow-state-dev/github`.
- `c:accepted`, `c:once`, `c:sender`: with `github()` added, the same review, delivered twice, is one stored message in the session that follows the pull request, carrying the comment, from `service:github`.
**Anti-game:** Graded on what npm lists, what the installed files hold, what the running app answers and what it stored, never on this checkout's source. `a:real` and `c:real` fail on a package linked from the workspace, which would hide a missing dependency. The list npm gives is floored with `over`, so an empty install is CAN'T TELL.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/kits/an-app-without-github-gets-no-github-code/run.mts` (builds the packages first; `GOAL_PREBUILT=1` packs what is built). About 30 seconds.
**Control:** `GOAL_CONTROL=packages-before`, with `GOAL_BEFORE_CHECKOUT` naming a checkout of the commit before this change (`f418618b6a`) after `pnpm install`: the same install from its packages. Must fail `a:packages` and `a:calls`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-31 | FIX-3482 implementation (pre-push) | n/a | PASS | npm lists client, contracts, core, engine, orchestration, projects, scheduled, tools, workforce, workspace; webhook 404 without `github()`; with it, delivered twice (202, 202), stored 1 message from `service:github` |
| 2026-12-31 | `f418618b6a` | n/a | FAIL (expected) | `packages-before`: `a:packages` lists `workstreams`; `a:calls` names six files under `service-flows/github/` |
