# FIX-1719 · Evolution

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md) · [Docs](DOCS.md) · **Evolution**

| Prior intent and precise source | Treatment | Why / evidence | Replacement | Compatibility |
|---|---|---|---|---|
| Epic Q2's recommendation and ER-4 / ER-20: every hire and every fire is an approval; [`../../epics/FIX-1650/DECISIONS.md#q2`](../../epics/FIX-1650/DECISIONS.md#q2), [`BUSINESS-RULES.md`](../../epics/FIX-1650/BUSINESS-RULES.md#what-a-team-gets-and-what-it-doesnt) | **Amended**: hire does not ask; fire and repair do | Jake on #2602 (comment 5937962361): "For now, ops can just hire without asking." The epic amendment recording it is in flight | [D2](DECISIONS.md#d2) | Hire approval returns by adding `hire` to `askBefore` |
| Epic Q2's recommendation: two org seats, CoS and Ops, with Ops holding hire and fire; [`../../epics/FIX-1650/DECISIONS.md#q2`](../../epics/FIX-1650/DECISIONS.md#q2) | **Amended**: one org seat, CoS, holds hire and fire; other seats ask it by message | Jake's call relayed on #2613 (comment 5939127612), being confirmed with him; amendment #2609 records it | [D3](DECISIONS.md#d3) | Nothing shipped; no Ops template exists to remove |
| FIX-1414: org-level workers either become real addressable seats or are refused loudly; Linear FIX-1414 and the Architect's spec bar (no repository artifact; closed Done 2026-09-18 with no change on `main`) | **Retained**, built here: real seats, a teamless id | `read-workforce-directory.ts:14-16` still passes over `org/workers/`; `published-tree-surface.test.ts:168-175` still names FIX-1414 | [D1](DECISIONS.md#d1), PLAN S1 to S3 | Trees with no `org/workers/` are unchanged |
| A declared seat's id is `<team>.<name>`; `workers-on-disk.md` → "A worker's identity", `read-workforce-directory.ts:341` (`mintWorkerId`) | **Amended**: an org seat's id is its folder name | Every dot-splitting reader is listed by [`poc/id-readers/check.mjs`](poc/id-readers/check.mjs) | PLAN S2 | Team seat ids unchanged |
| The seat-hire tools mint and retire with no gate; [`seat-hire-mixin.ts`](../../../packages/workforce/src/seat-hire-mixin.ts) header, FIX-1480 | **Amended**, additively: an optional ask before named verbs | ER-20 | PLAN S4 | Omitted, behaviour is today's |

Nothing is superseded. FIX-1621 is a dependency, not a predecessor: it owns the fire path this
issue calls.

<a name="amendment-after-merge-cross-spec-alignment"></a>
## Amendment after merge: cross-spec alignment

The original review is [#2613](https://github.com/fixpoint-labs/flow-state-dev/pull/2613). This
amendment is a new PR from `main`, shared with the epic, FIX-1621 and FIX-1718, on the EM's calls
after a cross-spec review. The approach is unchanged.

| What | Treatment | Why |
|---|---|---|
| S6, CoS's `tools:` | **Amended**: `[hire, fire, rehire, brokenSeats]`, with DECISIONS and the SPEC tree to match | The epic's leg c (an orphan listed with its reason) needs a path through CoS |
| "Posts to a project's channel"; DECISIONS' "which project channel it joins" | **Clarified**: CoS posts to a project's room by being on FIX-1718's default template; it never joins | Seats never `join` ([FIX-1718 BR-11](https://github.com/fixpoint-labs/flow-state-dev/blob/aa9123f8018f10e39df5ddae4e8fc6408b563533/specs/issues/FIX-1718/BUSINESS-RULES.md#the-template-and-the-talk-session)) |
| DOCS, the opt-in step | **Amended**: names `askBefore: ["fire"]` | The approval on fire holds only through that setting |
| DOCS, the epic's CoS paragraph | **Amended**: published without the project clause | FIX-1718's PR 4 publishes it |
