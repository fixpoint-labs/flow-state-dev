# Cycle 37 — Teammates 1.0 epic wrap (FIX-3151) (2026-12-13)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec with two D8 amendments, four child spec PRs and ten implementation PRs, from 12-09 00:05
to 12-13 21:53. Implementation took 1.5 Gitar and Codex passes per PR (cycle 36: 3.5; cycle 35: 2.1),
and no PR took more than four. Direction took 17 passes over 7 artifacts (2.4, the same as cycle 36).
The costly event was the re-scope on 12-10, before the measured batch started. The epic had skipped
child spec gates at the owner's request, and four PRs built overnight on 12-09 were closed unmerged:
about 23,500 added lines. In the batch, the recurring class is a CI check that replays a cached pass.
It has three incidents since October and was proven live on two more tests in this run (c).**

**Method: scope.** The caller named the batch: the ten implementation PRs merged for this epic and the
FIX-3188 spec PR, #6439. Per `distill-lessons`, we added the epic's own family: #6281 (the epic), #6323
and #6333 (D8 amendments). We also added the specs of the batch's other epic children: #6401 (FIX-3170),
#6397 (FIX-3199) and #6410 (FIX-3207). Linear was read through GraphQL (read-only), and the issues were
cross-checked against their PR attachments. **Not scored:** the earlier implementation PRs of the epic's
children, which merged before the batch. They are #6282 (FIX-3152), #6321 (FIX-3154), #6322 (FIX-3155),
and #6356, #6360, #6378 and #6385 (FIX-3169). The PRs closed at the re-scope are not scored either; they
are recorded at (a). FIX-3172 (#6411) and FIX-3198 (#6442) are children of FIX-3166 and FIX-3165. They
are in the batch because this epic's PRs stacked on them. **Passes** count distinct (bot,
`original_commit_id`) pairs with a top-level inline finding from Gitar, Codex or Greptile. Cursor's
automations are counted separately as **notes**, as in cycles 35 and 36. The shared `jhoffner` login
carries the owner's review comments ("Architect pass") and the agents' replies. It is not counted as a
pass, and the architect passes are recorded at (f). **A direction artifact's round is a pass**, and its
endpoint is merge, labelled as such. Direction approval is not in the review data. **Not scored:** carry
of earlier cycles' fixes. Cycle 36 left no proposal to score.

### Direction artifacts

| PR | Passes | Notes | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|---|
| [#6281](https://github.com/fixpoint-labs/flow-state-dev/pull/6281) epic | 6 | 10 | merge 12-10 18:55 | Round 1 (12-09 00:06): the spec skipped child spec gates and issue specs (`philosophy-drift`; the owner's call, kept). It also coined terms with no glossary entry, did not open with the problem in plain words (BP-039), and had no six-part sign-off (BP-041) (`philosophy-drift` ×3, fixed). DECISIONS' `#dN` links did not resolve (`docs-miss`). Settings precedence between the file and the variables (`spec-ambiguity`). `missed-edge-case` ×3: kit identity was undefined (Gitar), and Cursor's two Mediums, a kit name not held to one path segment and the plain-HTTP checks living in the super app's settings rather than the sign-in. `design-off` ×2: Cursor's High, that kits in the coding workspace load as server code, and Gitar's finding that Kit Builder's restart approval does not cover the kit's code. Round 2 (12-09 13:59): D3 left two writers of `workforce.gen.ts` (`spec-ambiguity`). Then came the re-scope (a). `stale-restatement` ×3 followed: the reversed no-DevTool rationale, D2–D6 superseded under stacked PRs that still built on them, and D8's tightening against open sign-off item 4. A fourth, that SPEC claimed a Linear re-scope not yet made, was refuted (`nit`) | **yes**: re-scoped on day 2 |
| [#6323](https://github.com/fixpoint-labs/flow-state-dev/pull/6323) D8 amend | 2 | 4 | merge 12-10 20:10 | The plain-HTTP opt-in is read only from the started environment. `spec-ambiguity` ×2: the super app was cited as the model while its names and exit code differ, and a `.env.local` exclusion conflicted with `fsdev serve`'s env loading. Cursor High: the two gate variables are read from a process a folder's file can already reach (`missed-edge-case`) | no |
| [#6333](https://github.com/fixpoint-labs/flow-state-dev/pull/6333) D8 amend | 2 | 5 | merge 12-10 23:24 | D8 did not say where the hash lives in Docker (`spec-ambiguity`). `missed-edge-case` ×2: offline cracking left out of the threat model, and the hash placed in the same volume as the app folder. SPEC still named the old volume (`stale-restatement`) | no |
| [#6401](https://github.com/fixpoint-labs/flow-state-dev/pull/6401) FIX-3170 | 2 | 6 | merge 12-12 23:18 | R1 marked "met" for root files this PR doesn't add (`docs-miss`, `overclaim`). The POC sweep exited non-zero on zero hits, and its control's miss guard was unreachable (`missed-edge-case` ×2, the second also `vacuous-assertion`). Cursor: the SPEC Signal row still stopped at legs `a`–`e` after DECISIONS added an fsdev leg (`stale-restatement`, fixed) | no |
| [#6397](https://github.com/fixpoint-labs/flow-state-dev/pull/6397) FIX-3199 | 2 | 4 | merge 12-13 00:21 | Alt text kept the superseded choice (`stale-restatement`). Cursor found that the preload deletes its variable in the restart parent, not in the serving child (`missed-edge-case`, fixed). Gitar's second, that the retired-name refusal has no lasting check, was declined by D2 (`nit`) | no |
| [#6410](https://github.com/fixpoint-labs/flow-state-dev/pull/6410) FIX-3207 | 2 | 5 | merge 12-13 00:04 | Gitar, Security: a trusted folder's worker could take a built-in's role by name. D1 was reversed: built-in names are reserved (`design-off`). Then `spec-ambiguity` ×3, on a snippet, the refusal mechanism, and a dependency on an unmerged field of #6411. "Read once" wording against the second read it keeps (`stale-restatement`) | **yes**: D1 reversed |
| [#6439](https://github.com/fixpoint-labs/flow-state-dev/pull/6439) FIX-3188 | 1 | 5 | merge 12-13 20:18, **one minute after it opened** | Every bot comment came after the merge. Two contradictions between SPEC and DECISIONS (`stale-restatement` ×2). Cursor High: a coding task could inherit the hash (`missed-edge-case`). That was the spec's open 2, built in #6444 | no |

### Implementation

| PR | Passes (G+C) | Findings | Cursor notes | Shape of the rework | Felt off? |
|---|---|---|---|---|---|
| [#6406](https://github.com/fixpoint-labs/flow-state-dev/pull/6406) 3210 | 1 | 2 | 2 | Exists because of (c). A "breaking rename" finding was refuted, since the shape was unreleased, and a deleted test was the owner's call (`nit` ×2) | no |
| [#6407](https://github.com/fixpoint-labs/flow-state-dev/pull/6407) 3170 | 1 | 2 | 4 | Leg *a* moved inside the clone (`missed-edge-case`). The PR text claimed legs the runner dropped (`docs-miss`, `overclaim`). Cursor High: a trusted folder's setup runs `pnpm install` lifecycle scripts (`missed-edge-case`). Left open for the owner and filed as FIX-3242. The architect pass made three cuts (f) | no |
| [#6430](https://github.com/fixpoint-labs/flow-state-dev/pull/6430) 3218 | 0 | 0 | 4 | Bug found by the closure (e) | no |
| [#6414](https://github.com/fixpoint-labs/flow-state-dev/pull/6414) 3199 | 1 | 1 | 5 | The refusal of the retired variables has no test. Declined per D2 (`nit`). Cursor named `freePort` and `stopProcessGroup` copies in the goal (f) | no |
| [#6431](https://github.com/fixpoint-labs/flow-state-dev/pull/6431) 3221 | 0 | 0 | 4 | Optional notes only | no |
| [#6411](https://github.com/fixpoint-labs/flow-state-dev/pull/6411) 3172 | 3 | 3 | 3 | Stale kits doc (`stale-restatement`). The changeset named a parse no longer exported (`docs-miss`). `fillSlotsFromFiles` skipped the slot schema (`missed-edge-case`). Cursor High: one root's `TEAM.md` reached every worker on that team id (`missed-edge-case`, fixed, 522fef1). It inherited a red from main (c) | no |
| [#6423](https://github.com/fixpoint-labs/flow-state-dev/pull/6423) 3207 | 1 | 1 | 3 | Codex: the reservation preflight refused a plugin's valid required file (`missed-edge-case`). Two architect passes: `readWorkforceFills` copied `readWorkforceRoster`, and the file label was rebuilt (f). 19 commits, 6 of them merges of its base (d) | no |
| [#6426](https://github.com/fixpoint-labs/flow-state-dev/pull/6426) 3162 closure | 2 | 3 | 6 | `chown` needs root. A floor-less `.every` passed on zero model calls (`vacuous-assertion`). Images were left after teardown (`missed-edge-case` ×3). The architect pass found a stub-model copy (f). Cursor's six `/simplify` notes were agreed and deferred to "the next push" | no |
| [#6442](https://github.com/fixpoint-labs/flow-state-dev/pull/6442) 3198 | 2 | 2 | 4 | A test mocked the error class it checks; it was answered with the goal's end-to-end legs (`missed-edge-case`, `vacuous-assertion`). `$PORT` from an env file was ignored (`missed-edge-case`). It also carries #6444's proxy fix (b) | no |
| [#6444](https://github.com/fixpoint-labs/flow-state-dev/pull/6444) 3188 | 4 | 6 | 4 | Codex: a loopback bind behind a Host-preserving proxy answered 403 (`missed-edge-case`, (b)). The cookie-name test was unpinned (`missed-edge-case`, `vacuous-assertion`, fixed). The refusal dropped its guidance (`docs-miss`). A planning label sat in a comment (`nit`, BP-006). The goal log repeated rows (`nit`, `overclaim`). The `/proc` wait (`design-off`, (g)) | **yes**: (g) |

**Load.** Direction: 17 passes over 7 artifacts (2.4; cycle 36: 2.4). The epic family took 10 and the
four child specs took 7 (1.75). No artifact reached a third pass after a direction-level finding except
#6281, whose six passes span a re-scope. Implementation: 15 passes over 10 PRs (1.5; cycle 36: 3.5),
20 findings, 39 Cursor notes. Cycle 36's watch item was implementation passes on mechanism PRs at a trust
boundary. The two trust-boundary PRs here, #6442 and #6444 (sign-in), took 2 and 4 passes. That is
under cycle 36's 3.5 mean and far under its 16-pass outlier.

**Classes.** Gitar and Codex findings, plus Cursor's Highs and Mediums; Cursor's other notes are `nit`.
Every count is the sum of the class tags in the rows above.
Direction: `missed-edge-case` 10 (#6281 ×3, #6323, #6333 ×2, #6401 ×2, #6397, #6439), `stale-restatement`
9 (#6281 ×3, #6333, #6401, #6397, #6410, #6439 ×2), `spec-ambiguity` 8 (#6281 ×2, #6323 ×2, #6333,
#6410 ×3), `philosophy-drift` 4 (all #6281, round 1), `design-off` 3 (#6281 ×2, #6410), `docs-miss` 2
(#6281, #6401), `nit` 2 tagged (#6281, #6397) plus Cursor's untagged notes. Implementation:
`missed-edge-case` 12 (#6407 ×2, #6411 ×2, #6423, #6426 ×3, #6442 ×2, #6444 ×2; two are Cursor Highs, on
#6407 and #6411), `docs-miss` 3 (#6407, #6411, #6444), `stale-restatement` 1 (#6411), `design-off` 1
(#6444, (g)), and `nit` 5 (#6406 ×2, #6414, #6444 ×2), which is excluded from the signal. Reading labels:
`vacuous-assertion` 4 (#6401's control, #6426's floor, #6442's mocked class, #6444's cookie name) and
`overclaim` 3 (#6401's R1, #6407's PR text, #6444's goal log).

**design-off: 4 (3 direction, 1 implementation).** **Claims (looped / settled / verdicts):** 0 / 0 / —.

**Reviewer exhaustion:** none. **Merged with a finding open:** #6444's `/proc` wait, moved to FIX-3236
(g). #6407's Cursor High stayed open for the owner and is filed as FIX-3242. #6426's deferred `/simplify`
notes are fixture code and were not filed.

- **(a) An epic built without child gates, then re-scoped.** On 12-09 the owner asked for the whole set
  to be built that night with no gate between children. #6281 recorded that choice. Gitar flagged it in
  round 1 (BP-037, BP-040), and Cursor flagged the missing closure issue. Overnight, four stacked PRs
  were opened: #6284 kits (+3,946), #6285 Settings and kit screens (+3,516, on #6284's branch), #6287
  server install (+3,418, on #6285's branch) and #6288 the Mac app (+12,578). On 12-10 the epic was
  re-scoped. D2–D6 and D10 moved to the kit/plugin model (FIX-3165, FIX-3166, FIX-3167). All four PRs
  were closed unmerged, about 23,500 added lines. #6285's non-kit half was rebuilt as #6321 and #6287 as
  #6322; #6284 moved to FIX-3166, and #6288 waits until after 1.0. Both Highs on #6281, kit code loading
  from the coding workspace and Kit Builder's approval, were on decisions the re-scope removed.
  **Recorded; no proposal.** This is the first such incident in the ledger (searched "closed unmerged",
  "without a gate", "no gate"). The gate rule existed and was cited in round 1; skipping it was the
  owner's explicit product call. Carried to the wrap analysis.
- **(b) The loopback Host check refused a proxy, twice.** FIX-2806 (11-17) made `serve()` refuse a
  non-loopback `Host` on a loopback bind (the DNS-rebinding check). On 12-01, 394b8b4 found it answering
  403 to the super app's Railway proxy. That fix went in the caller: the proxy now sends
  `Host: 127.0.0.1:<port>`. On 12-13, Codex on #6444 found the same 403 for `teammates serve
  --host 127.0.0.1` behind a Host-preserving HTTPS proxy, once the gateway (which rewrote Host) was
  deleted. That fix went in the owning layer (114d358 on #6442): with the sign-in on and
  `<APP>_TRUST_PROXY=1`, the check lifts. Without `_TRUST_PROXY`, start prints a start-up line. Both
  times the symptom was a bare `403 Forbidden` (`packages/node/src/serve.ts:334`) that names neither the
  check nor the fix. The super app's README documents that 403 as a known trap. **Recorded; candidate,
  not proposed.** The second fix went where tenet 5 puts it. The remaining gap is that the refusal does
  not name itself, the rung-3 shape. Whether a remote caller may be told which variable lifts a security
  check is a BP-031-adjacent owner call. Watch for a third 403 report.
- **(c) A check that replays a cached pass on main.** `packages/core/test/flow-state-spelling.test.ts`
  (FIX-3177, 12-11) reads every package's source, but turbo keys core's test task on core's files only.
  #6378 added two hand-built `.flow-state` paths in Teammates, and main stayed green. In this batch, the
  red surfaced on #6411 and #6423 (three comments explaining it, at 23:41, 00:21 and 14:38), and #6406
  (FIX-3210) exists to clear it. FIX-3209 is filed in Backlog. **This is the third incident of the
  class.** FIX-1759 (10-04): workforce's test quoted an `apps/docs` page. FIX-3003 (11-29): the goals
  typecheck read Shift Manager by relative path. Each was fixed for its own test. The rule has been in
  `docs/contributing/development-setup.md` since 11-17 ("a test that reads a file outside the package
  must declare that file in the package's own `turbo.json`"), and two incidents came after it. **Proven
  live today on two more tests** (turbo 2.9.16 `--dry=json`, task hashes before and after an edit in this
  worktree): planting `resolveInProcessPrincipal` in `packages/node/src/serve.ts` leaves `engine#test` at
  `017b2b1e6f9bb362`. That test is engine's check that no adapter reaches the in-process entry point.
  Appending to `scripts/check-retired-terms.mjs` leaves `core#test` at `71d9f97e869f8199`, though
  `retired-terms-check.test.ts` imports that script. Control: an edit to `packages/engine/src/index.ts`
  moves `engine#test` to `15f0bed47486cec7`. **Proposed below.**
- **(d) Stacked PRs.** #6423 stacked on #6411, and #6444 on #6442. Each pair merged in the same second
  (18:54:51 and 21:53:31). The stacked PR's merge commit (a40520b, b6ec8e7) has its base's main merge as
  first parent, and both heads are ancestors of `origin/main`, so nothing was lost. Cost: 9 of the two
  stacked PRs' 27 commits are merges of their base, and one 1-line trim (e) followed a base merge. No
  review pass went to the stack. Cycles 34 (d) and 35 (c) recorded the same. **Recorded.** These are
  cross-issue stacks, not `issue-multi-pr`'s sub-PRs. Merging each pair together is what kept the content,
  as in cycles 34 and 35.
- **(e) The Teammates configuration line cap.** `packages/teammates/test/inventory.test.ts` caps the
  lab's configuration (250 lines since 11-29, 310 before). Merging #6411 into FIX-3207 took it to 251,
  and ecb4cac dropped a duplicate comment. #6430 moved its wrapper into `server/` to fit (f0ea3e9). Since
  11-18, `main` carries eight such trims and two cap raises. **Recorded; no proposal.** This is rung 4
  working as designed: it goes red on the PR that crosses the cap and names the count. Each trim was one
  commit with no review pass, and #6430's is the move the cap exists to cause. Some trims delete a
  comment. They should not cut a docblock BP-007 requires, but none in this batch did.
- **(f) The owner's architect passes found a copy of an existing helper on five of ten PRs.** #6407's
  runner copied the lab's `serveTeammatesFolder`. #6423's `readWorkforceFills` copied
  `readWorkforceRoster`, and its file label rebuilt the walk's private `labelOf`. #6426's
  `stub-model.mts` copied `scripts/packed-install/fixtures/stub-model.mjs`. #6442 had a second health-path
  default. On #6414, Cursor named `freePort` and `stopProcessGroup` copies. All except #6414's were cut
  before merge, one commit each. Cycle 36 (e) recorded the same shape (FIX-3192). **Recorded; watch
  item.** fallow reports duplication without failing it (`.fallowrc.json`, on purpose). The catch works,
  and its cost is one commit per PR.
- **(g) A test worked around a framework race.** #6444's `home-repository.test.ts` scans
  `/proc/*/stat` for up to 30 s, waiting for a `claude-agent-sdk` child before deleting its temp home. The
  cause is in `harness-manager/src/kit/harnesses-kit.ts`: `install` fires the readiness check and
  `dispose()` does not await it. The owner's architect pass and Gitar both named it, and it merged with
  the wait in place. The fix and the stub-harness test are FIX-3236 (Backlog). **Recorded; no
  proposal.** There is one instance; the `/proc` reads in `goals/lib/server.mts` are legitimate
  process-group checks. Tenet 5 already says this ("when a failure forces a workaround at the call site,
  the bug usually lives one layer down"), and review caught it before merge.
- **(h) The closure found a bug before the set merged.** The FIX-3162 closure run filed FIX-3218
  (Teammates exits at start when `origin` is unreachable) at 12-12 23:57. It merged as #6430 before the
  closure. This reverses cycle 36 (c), where the closure ran last and found nothing. Main also carried a
  second inherited red, two `apps/super-app/proxy.test.mjs` throttle tests named on #6414. That is not
  this epic's and was not traced.

**Epic row:** `ways per job: serve an app on a network 3→1 (Teammates' gateway, fsdev serve's own host and
runAppHost, to runAppHost; FIX-3198 + FIX-3188, audited) · sign a caller in 2→2 (the super app's proxy and
Teammates' gateway, to the super app's proxy and the app host, both on createSignIn; the super app's is out
of scope by FIX-3188) · name a folder's session cookie 1→1 (the gateway's inline name, to sessionCookie) ·
answer a public Host behind a same-machine proxy 2→2 (the gateway's and the super app's Host rewrites, to
the super app's rewrite and <APP>_TRUST_PROXY) · mark a page as signed in 1→1 (SIGN_IN_META, to the
host's signInMeta) · walk an app folder's workforce files 3→1 (FIX-3172's count; fsdev gen's codegen
walk left outside its measure) · read a skills folder outside a kit 1→2 (a parse over a hand walk in two
callers; fold candidate FIX-3244) · choose Teammates' folder 1→1 (FIX-3199's count; TEAMMATES_WORKDIR and
TEAMMATES_APP refused by name) · spell a .flow-state path in Teammates 3→1 (the Settings screen's two
hand-built paths, to the paths the server sends) · resolve a plugin kit's host imports 0→1 (new, FIX-3221)
· cut a run's base when origin is away 1→1 (a wrapper over workspace's remoteDefaultBranch) · poll in a
goal 7→8 (goal()'s until and six local waitFor copies, plus goals/lib waitFor, which the owner asked for;
not filed)`.

**Job audit, additions considered.** From the merged issue specs' what's-already-here tables, the
mechanism classifier on each PR, and the merged diffs.
- `fillSlotsFromFiles`, `ignoredName`, `workforceFileSlots`, `readWorkforceRoster`, `assembleRoster`,
  `skillsFromFiles` (`skillFromFiles` moved to `/internal`), and `createFlowState({ root })` refused by
  name (FIX-3172): walk an app folder's workforce files; read a skills folder.
- `fileLabel`, `readWorkforceFills`, `teamKey`, `pluginSettingsKey`, and the built-in team as a code fill
  (FIX-3207): walk an app folder's workforce files; store a plugin's settings (one key builder, in
  `app/admin/plugins.ts`).
- `signInVariables`, `sessionCookie`, sign-in on `runAppHost`, `hash-password` built into
  `createAppCli`, `fsdev serve` on `runAppHost`, and `<APP>_TRUST_PROXY` lifting the loopback Host check
  (FIX-3198): serve an app on a network; sign a caller in; answer a public Host behind a proxy.
- `signInMeta`, the deleted gateway, `server/sign-in.ts` and `SIGN_IN_META`, and a memoised
  `takeHandedSignIn` (FIX-3188): sign a caller in; mark a page as signed in.
- Host-library resolve hooks for plugin kits (FIX-3221): resolve a plugin kit's host imports.
- `cutFromOriginDefault` in Teammates' server (FIX-3218): cut a run's base.
- Admin views send `keyFile` and the folder's settings path (FIX-3210): spell a `.flow-state` path.
- `teammates start <folder>` from the super app, and the retired variables refused (FIX-3199): choose
  Teammates' folder.
- The root `.flow-state/` and `teammates` script, and `serveTeammatesFolder({ cwd })` (FIX-3170): the
  repository's own install; goal tooling.
- The closure goal, `goals/lib/time.mts` `waitFor`, and the stub model's `onServed`/`answer` (FIX-3162):
  poll in a goal; stand up a stub model (the copy was folded before merge, 1→1).

Jobs with two or more additions, audited once each (read-only `git grep` across `packages/`, `apps/`,
`labs/`, `goals/` and `examples/`):
- **Sign a caller in / serve on a network.** `createSignIn` has two callers, `apps/super-app/run.mjs` and
  `packages/app/src/host/server/serve-host.ts`. The cookie name is spelled once (`sessionCookie`), and
  the variable names once (`signInVariables`). `TEAMMATES_TRUST_PROXY` survives only in `install.sh`'s
  operator text. The super app's Host rewrite (`proxy.mjs:321`) and the host's `_TRUST_PROXY` lift are
  two ways to answer behind a proxy. They are not folded, because the lift only applies with the sign-in
  on, and the super app proxies apps that may have none.
- **Walk an app folder's files.** The only walk is `fillSlotsFromFiles` (`engine/src/folder/fill.ts`).
  `readWorkforceFills` and `readWorkforceRoster` are two layers of one function in `read-roster.ts`, not
  two ways. `readWorkforceFolder` is gone. Left over: two callers spell "list a skills folder and parse
  it" by hand (`apps/kitchen-sink/.../features.ts:53-57` and
  `examples/guides/routing-with-evaluators/src/activate.ts`). The implementer agreed on #6411 and kept
  it out of scope. **Filed as FIX-3244**, related to FIX-3172, in "Teammates and plugins", deduped
  against a Linear text search.

## Proposal: encode the cache-key rule (c)

**The class.** A test or typecheck reads files outside its own package, the turbo task's cache key does
not cover them, and CI replays a stale pass. The break then surfaces on the next unrelated PR to touch
that package. That has happened three times (FIX-1759, FIX-3003, FIX-3209), and today it holds for
engine's adapter-boundary test and core's tests of root scripts. The rule is written as prose (rung 5),
and two of the three incidents came after it was. Each fix so far has covered one test.

**The smallest encoding (rung 3).** Add a CI check, beside `scripts/check-retired-terms.mjs`. It fails
when a test file under `packages/*/` resolves a path above its package root (a relative import or
`resolve(import.meta.dirname, "../..…")` that leaves the package, or `git ls-files` from the repository
root) and the package's test task declares no `$TURBO_ROOT$/…` input covering that path. The error
names the file and the exact `turbo.json` lines to add, per `development-setup.md`. Prove it red on
`flow-state-spelling.test.ts` (FIX-3209's instance), `in-process-principal.test.ts`, and
`retired-terms-check.test.ts` before it lands. A regex prototype in this run flagged 23 core test files,
and files in seven other packages that declare no root input. It missed `in-process-principal.test.ts`
(its path has no trailing slash), so the real check needs to resolve paths, not match them. Most of
core's hits are tests of root scripts. The check should therefore fail only on additions, with the
current set listed (rung 3's "if the pattern is already common" clause). The cost: wider inputs make core's test task re-run more often, which is the price FIX-3209's
done-when already accepts.

**Where it lands.** Widen FIX-3209's "Done when" to cover the class rather than one test, and add a row
to the rule→enforcer table in `distill-lessons` when the check merges. Neither is edited in this PR. The
owner rules first.

**What would change my mind.** If CI dropped the turbo cache for test tasks, the class could not happen,
and rung 1 would beat rung 3. That trades CI minutes for it, and it is the owner's call. If the
prototype's count shows most cross-package reads are root-script imports that CI also runs as their own
step, the check could cover only reads of `packages/**` source.

**Not proposed.** (b): one tenet-5 fix already landed at the owner. Naming the check in the 403 is a
BP-031-adjacent call, so it is a watch item. (d) and (e) cost no review pass. (f) is caught by review,
one commit each. (g) is a single instance that tenet 5 covers and review caught. (a) was the owner's
explicit call, carried to the wrap analysis.

Watch items for cycle 38: a third Host-check 403 report (b); copies cut by architect passes per PR (f),
against this cycle's five of ten; implementation passes, against this cycle's 1.5.
