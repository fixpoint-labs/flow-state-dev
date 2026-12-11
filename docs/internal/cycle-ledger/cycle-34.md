# Cycle 34 — vocabulary glossary epic wrap (FIX-2600) (2026-12-07)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec, one issue spec set (four specs), one amendment, one later issue spec, and 12
implementation PRs (three of them docs-fixes), from 11-07 to 11-10. Every direction artifact closed
in one round, and implementation took 1.9 passes per PR (cycle 33: 1.1 and 2.4). Most of the cost sat
in one PR: #4934's regex export guard took 7 of the 23 passes. Four regex fixes in a row, each
answering a syntax form the last one missed. FIX-2631 then replaced the regexes with the TypeScript
parser, and its review found four gaps in one pass, all fixed in one commit.**

The classes, checked against the PRs' reviews, threads, commits, issue events and the Linear state history:

- **(a) A completeness check over code syntax, built on regexes** (`missed-edge-case`). Instances:
  - **#4934 (FIX-2479 s6).** The resource entry's Row matchers missed one syntax form after another.
    Codex at 67f681c: names exported through an export list, and plural word parts
    (`TaskRowsPage`). Fixed at c5eb04a. Codex at f0e1dea: the export-list lookbehind was quadratic,
    7.6 s on one file. Fixed at 47ab265. Codex at 664382c: exported destructuring. Fixed at 41774b0.
    Gitar at 4b75af5 and 55579ac: a comment inside an export list or a pattern hid a member. The
    lookbehind rewrite had introduced that regression. Fixed at 96ea5f2. One form, several
    declarators in one `export const`, was left out of scope.
    That makes six syntax findings over five reviewed commits and four fix commits.
  - **#4981 (FIX-2631)** replaced the matchers with a parser walk (`NAME_READS` in
    `scripts/check-retired-terms.mjs`). Its review found four distinct gaps on one commit, 366107a:
    a parameter inside an exported const read as exported (Gitar, and Codex as well), object-literal
    methods read as declarations, non-ASCII paths failing open, and three declaration forms with no
    read. All four were real, and all were fixed in 3cd64e4. On a parser, each gap is one more node
    kind. On a regex, each gap was a new pattern, and the fourth pattern broke the second.
  - **Earlier cycles** recorded the same shape: cycle 14 (#1921, a TypeScript source regex),
    cycle 17 (#2023, `gap-check`'s regex could not match the canonical API) and cycle 30 (a code-span
    parser that reached CommonMark's rules on its third pass). **Proposed below (fix 1).**
- **(b) A count sized the work on a narrower set than the check that enforces it**
  (`missed-edge-case`; BP-003's "command aimed at a neighbour of the claim"). Instances:
  - **#4979.** The guard reads `.svg`, but FIX-2631's census counted prose lines only, so it missed
    the label "The task rows" in `board-two-things.svg` (Gitar). The census walked the guard's own
    areas (`areaOf`, `readTrackedTree`) and then filtered prose with its own `.md|.mdx` pattern.
    So it covered every file, but not every file type the guard reads.
  - **#4976.** The spec's parser name set was narrower than the four regex matchers it replaced.
    It had no type aliases, interfaces, enums or import aliases (Gitar). Fixed at bfd462b.
  - **#4911.** The amendment's exemption named two released messages, but the docs quote three
    (Codex P2, Gitar). Its table of four app-visible values also missed the owner-segment refusal.
    A sweep of every string literal then found 81 message sites (b271a21).
  - **#4912.** The docs-fix was checked with the rule's own prose regex, which came back clean. It
    missed "the task collection holds the rows" in a figure description (Gitar), and the second look
    found the figure's SVG only half converted.

  BP-003 already names this shape, and `issue-spec` Step 5 already asks for a checker with a
  totality assertion. FIX-2631 had both, and the gap still got through. **Proposed below (fix 2).**
- **(c) A rename that crossed a contract no type checks** (`missed-edge-case`; `overclaim` once).
  - **#4930.** The scripted harness's matcher was renamed to `Task `, but Shift Manager's prompt
    still wrote `Row ` (Codex P2). The PR body had said no prompt wrote that line. The fix's own
    test matcher then also matched the answer prompt's `Task` line (Gitar, fixed at 62cf1cd).
  - **#4908.** Renaming a lab worker's folder changed its stored worker id. That broke the goal
    fixtures (Gitar and Codex), and an existing conversation would have been stranded (Codex). The
    rename was reverted, and "Lead" stayed as the display name only. The revert's follow-up then
    missed one path (Codex, fixed at 1f8006c).

  **Already folded:** the task line now has one producer,
  `packages/harness-manager/src/coding-brief.ts:94`, in the same package as its reader,
  `scripted-harness.ts:38`. That is cycle 33's `codingBrief`. **Recorded, not proposed.**
- **(d) Stacked PRs.** At 13:40 the owner rebased #4926 and #4930 in the GitHub UI: both show a
  force-push event, and their commits were re-committed by GitHub. The coordinator repaired s5 by
  merging up (d54213f). #4930's base was never moved off the s3 branch. It merged into
  `fix/FIX-2479-s3-orchestration-and-hold` at 14:41:37, one second after #4926 merged that branch to
  main. Its content reached main through #4931's merge-ups: per the compare API, 62cf1cd is an
  ancestor of main. That was a near miss with no work lost. On #4981, a hosted agent
  (`copilot-swe-agent`) merged main in twice (a06b4db, 4b74d2f) and resolved the conflicts
  correctly. No review round went to any of this. **Recorded.**
- **(e) Flaky tests (signal only, filed separately).** On #4979, workforce
  `coordinator-rounds.test.ts` timed out. On #4981, `conversation-board-dispatch.test.ts` failed
  once. On #4926 and #4930, engine `session-stream-conformance.test.ts` took 1190 ms against a 500 ms
  limit. Each passed on re-run. The third test the coordinator named,
  `codegen-resource-modules`, is not in any PR thread, so it is not verified here.
- **(f) Spec word budgets.** 10 of the 12 spec documents run over budget. Counts are prose words on
  `main`, with fences excluded; budgets are 1,000 / 900 for an issue spec and 1,200 / 1,500 for an
  epic spec:
  - FIX-2631: 1,469 / 1,569
  - FIX-2479, amendment included: 1,843 / 2,341
  - FIX-2601: 1,410 / 1,443
  - FIX-2354: 1,206 / 866
  - FIX-2602: 1,282 / 675
  - the epic: 1,916 / 2,122

  No reviewer flagged length, and every direction artifact closed in one round, so the overrun cost
  no round here. **Recorded, not proposed.** A check would be decoration until overrun shows up as cost.
- **(g) The closure closed without a PR.** FIX-2602 went Spec Approved → Canceled → Backlog → Done
  at 11-27 23:17. Its D1, a committed goal check in Process guards
  (`goals/vocabulary/glossary-is-the-one-lever/`), is not on main at c66a33f0. #4886's second look
  had suggested making it a wrap step instead. **Recorded for the wrap analysis.**

**Method: scope.** The epic's five Linear children (GraphQL, read-only). Every PR found by a REST
search for the epic and child ids, cross-checked against each issue's Linear attachments. For each
PR we read the reviews, inline threads with replies, conversation comments, commits and issue events
(`added_to_merge_queue`, `merged`, `head_ref_force_pushed`). Passes count distinct (bot, commit)
pairs with an inline finding before merge. Second-look and architecture passes appear on every PR,
posted from the shared login by a dispatched reviewer. On direction artifacts their findings are
classed. On implementation PRs they are not counted as passes. Spec endpoints are merge times.
Times are UTC. **Out of the sample:** #4937 (FIX-2613, not a child), #4923 (FIX-2604), #4946 and
#4970 (FIX-2614), FIX-2632 (the follow-up that renames existing local names), and PRs the id search
matched by number alone. **Not scored:** carry of earlier cycles' fixes. Cycle 33's fixes were
proposed after this epic merged. **Every act is behind the shared `jhoffner` login.**

### Direction artifacts

| PR | Rounds | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|
| [#4883](https://github.com/fixpoint-labs/flow-state-dev/pull/4883) epic | 1 | merge 11-07 00:42Z | Gitar: ER-3 left pending `.changeset` notes out of the trees every check reads. Codex P2: the hold rename misread the person-question exception the sweep keeps. Both fixed in 77bc4d6, six minutes after the PR opened | no |
| [#4886](https://github.com/fixpoint-labs/flow-state-dev/pull/4886) spec set (FIX-2601, 2354, 2479, 2602) | 1 | merge 11-07 14:37Z | Second look: FIX-2479 D1's reason was false, since both holds sit on `Task.holds`. The reason was rewritten and the value kept. The dual read was named permanent, and the anti-game rule made mechanical. Gitar: FIX-2602's control expected one failure where two would occur. Codex P2: whole-tree OPEN 0 conflicted with "docs at release", answered by a docs-fix PR (#4912). All fixed in 5fd4546. `external-dispatcher` went to the owner, which led to #4911 | no |
| [#4911](https://github.com/fixpoint-labs/flow-state-dev/pull/4911) FIX-2479 amend | 1 | merge 11-07 23:20Z | Codex P2 and Gitar: the exemption named two quoted messages, but the docs quote three. Gitar: the owner-segment refusal was missing, which led to the 81-site sweep (b). Second look: a self-expiring exemption, not adopted | no |
| [#4976](https://github.com/fixpoint-labs/flow-state-dev/pull/4976) FIX-2631 | 1 | merge 11-09 16:54Z | Gitar: the parser's name set was narrower than the regex set (b). Gitar: the pre-push hook read `HEAD`, not the pushed refs. Both fixed in bfd462b. Codex: no major issues | no |

### Implementation

| PR | Passes | Findings | Shape of the rework | Felt off? |
|---|---|---|---|---|
| [#4906](https://github.com/fixpoint-labs/flow-state-dev/pull/4906) 2601 | 2 | 3 | Glossary load-time validation gaps: a side-chain `position` typo enforced nothing; a path exemption also skipped `CollectionItem`; an exemption reached only one check. Owner kept the exemption shape. Fallow CI fixed | no |
| [#4908](https://github.com/fixpoint-labs/flow-state-dev/pull/4908) 2354 | 4 | 4 | A worker rename changed a stored id, then was reverted (c) | no |
| [#4909](https://github.com/fixpoint-labs/flow-state-dev/pull/4909) 2354 docs-fix | 0 | 0 | Three lines | no |
| [#4912](https://github.com/fixpoint-labs/flow-state-dev/pull/4912) 2479 docs-fix | 1 | 1 | A figure description that the prose regex missed (b) | no |
| [#4913](https://github.com/fixpoint-labs/flow-state-dev/pull/4913) 2479 s1 | 0 | 0 | Export check red on renamed root names; README added to the changeset's Docs line | no |
| [#4915](https://github.com/fixpoint-labs/flow-state-dev/pull/4915) 2479 s2 | 1 | 1 | Two pages missing from the Docs line (`docs-miss`). Left open and carried into s6, where it landed | no |
| [#4926](https://github.com/fixpoint-labs/flow-state-dev/pull/4926) 2479 s3 | 2 | 2 | Codex P2: a raw path read a legacy `"row"` hold marker past the dual read; fixed at the predicate. Gitar README note (a false positive under docs-at-release). Owner renamed `ticketClaimsTask` | no |
| [#4930](https://github.com/fixpoint-labs/flow-state-dev/pull/4930) 2479 s4 | 2 | 2 | The `Row ` / `Task ` string protocol, and a test that could no longer fail (c) | no |
| [#4931](https://github.com/fixpoint-labs/flow-state-dev/pull/4931) 2479 s5 | 1 | 2 | A UI component renamed as if it were stored state (`WorkerRow`), restored. README note (a false positive) | no |
| [#4934](https://github.com/fixpoint-labs/flow-state-dev/pull/4934) 2479 s6 | **7** | **9** | Regex syntax gaps ×6 (a). Parity replayed a frozen tree, so its control could not reach it (`vacuous-assertion`). A verdict row counted 20 where the comparison counted 21 (`overclaim`). A misplaced comment (`nit`) | no |
| [#4979](https://github.com/fixpoint-labs/flow-state-dev/pull/4979) 2631 docs-fix | 1 | 1 | The SVG label the census missed (b) | no |
| [#4981](https://github.com/fixpoint-labs/flow-state-dev/pull/4981) 2631 | 2 | 5 | Parser read gaps ×4, one found by both bots (a), all fixed in one commit | no |

**Load.** Direction: 4 rounds over 4 artifacts (1.0 each; cycle 33: 1.1). None reached a second
round. Implementation: 23 passes over 12 PRs (1.9 each; cycle 33: 2.4), with 30 inline findings
before merge and none after. #4934 holds 7 of the passes and 9 of the findings.

**Classes.** Direction (22): `missed-edge-case` 10, `spec-ambiguity` 2 (the dual read's exit, the
`external-dispatcher` rule), `nit` 10 (second-look notes recorded for the implementer). Implementation
(30): `missed-edge-case` 26, `nit` 3 (two bot false positives, one misplaced comment), `docs-miss` 1,
`design-off` 0. Reading labels: `vacuous-assertion` 2 (#4934 parity, #4930 test matcher), `overclaim`
2 (#4934 verdict row, #4930 PR body).

**design-off: 0.** **Claims (looped / settled / verdicts):** 0 / 0 / —.

**Reviewer exhaustion:** none. **Merged with a finding open:** #4915 (an optional Gitar note,
deferred to s6 by reply and honoured there).

**Epic row:** `ways per job: hold the retired-word rules 6→1 (docs/contributing/glossary.mjs;
cleared by FIX-2601's spec) · choose the files a vocabulary check reads 3→2 (the sweep's ROOTS and
the guard's AREAS became one tree map; the side-chain check keeps its own TypeScript walk) · refuse
only what a change adds 2→1 (the guard's diff-hunk mode went in FIX-2479 s6; FIX-2631's
--added-since reuses the export check's gitReader ratchet against HEAD^1) · read the names a
TypeScript file binds, for a vocabulary check 2→2 (the guard's regex matchers, 2 grown to 4 in s6,
became a parser walk on typescript; the side-chain check stays on ts-morph; fold candidate below) ·
read a stored record's retired marker 0→0 (#4926's permanent "row" hold dual read, added under
BP-030, is not on main at c66a33f0) · prove one glossary edit moves every check 0→0 (FIX-2602's D1
goal was never committed, see (g)).`

**Job audit, additions considered:**
- `docs/contributing/glossary.mjs` (#4906): hold the retired-word rules.
- The single tree map in the glossary (#4906 moved it, #4908 widened it): choose the files a
  vocabulary check reads.
- The guard's whole-tree reach (#4934) and `--added-since` (#4981): refuse only what a change adds.
- The Row regex matchers (#4934) and `NAME_READS` (#4981): read the names a TypeScript file binds.
- `withCurrentHoldMarker` (#4926): read a stored record's retired marker.
- FIX-2602's closure goal: prove one glossary edit moves every check.
- Renamed exports flagged by the mechanism check (`planResourcesPrefix`, `useCollectionResource`,
  `taskView`, `isOwnHold`, `openOwnHolds`, `parseWorkerResourceState`, `readRunRecord`,
  `tasksInSession`): renames of existing jobs, with no new way added.

The third and fourth jobs each had two additions from two issues, so they were audited here across
`scripts/` and `goals/`. The third finds one ratchet shape, shared by `check-root-exports.mjs` and
the guard. The fourth finds two parsers, and FIX-2601's reason for keeping the checks apart no longer
holds: "the guard's added-lines mode and the side-chain check's syntax tree are different jobs". s6
removed that mode, and FIX-2631 gave the guard its own syntax tree. **Fold candidate, for the
coordinator to file:** read TypeScript names for the vocabulary checks through one walker.
Backlog FIX-1168 (make the side-chain guard type-aware) overlaps it, so dedupe against that.
Not filed: the default base (merge base with origin/main, else `HEAD^1`) is written twice, in
`check-root-exports.mjs:322` and `.husky/pre-push:16`. Two lines.

## Fix 1 (a): no new regex over TypeScript declaration syntax in a check

**Proposed (rung 3, CI, ratcheted on added lines):** a Process-guards check that fails an added line
in `scripts/`, `goals/`, `docs/contributing/*.mjs` or `specs/**/poc/` if it builds a regex over
TypeScript declaration syntax. That means a regex literal, `String.raw` or `RegExp` string matching
`(export|import|interface|const|let|var|function|class|type)\s`. The error names the fix: parse with
`typescript` (`ts.createSourceFile`) and read nodes, as `scripts/check-retired-terms.mjs`
(`NAME_READS`) and `scripts/mechanism-exports.mjs` do.

- **Red on the real instances.** The added code lines of three #4934 commits match the pattern:
  c5eb04a (one line), 47ab265 (two) and 41774b0 (one). The parser commits 60661ab and 3cd64e4 (#4981), and #4934's last
  regex fix 96ea5f2, match none.
- **Existing hits.** 8 files in `scripts/`, `goals/` and `docs/contributing/`, and 16 under
  `specs/`, carry such a regex today (for example
  `goals/shift-manager/a-lab-is-worked-through-one-skinned-shell/parts.mts:409`). They stay, because
  the check reads added lines only.
- **What it costs.** A false positive on a regex over prose that happens to contain `type\s`. The
  allowed paths and an inline reason comment answer that.

## Fix 2 (b): a census counts with the check it sizes

**Proposed (one checklist line, `issue-spec` Step 5, "The spec's factual base gets a checker"):**
a third property beside *totality* and *a negative control*: **"The check's own file set and
matcher."** When a named check will enforce the counted thing, count with that check: its list mode
(`check-retired-terms.mjs --list <term>`) on a branch with the rule added. Otherwise import its walk
*and* its filters. A census that walks every file but filters with its own pattern is aimed at a
neighbour of the claim.

This is a skill line, not a check, because the count is spec-time evidence with no single enforcer
across checks. It sharpens the BP-003 shape already written rather than adding a rule. **Red on the
real instance:** FIX-2631's `poc/census/census.mjs` imports `areaOf` from the guard and then filters
with its own `DOC = /\.(?:md|mdx)$/`.

**Rejected:**
- A word-budget check for specs (f): the overrun cost no round.
- A shared formatter for the task line (c): already one producer since cycle 33.
- A rule on stacked-PR bases (d): no work was lost, and `issue-multi-pr` already owns restacking.
- Anything on the closure (g): an owner call, carried to the wrap analysis.
