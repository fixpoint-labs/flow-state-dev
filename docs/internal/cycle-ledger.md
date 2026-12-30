# Cycle ledger

Measurement instrument for the development loop, maintained by the `distill-lessons`
skill. One row per **spec, implementation, or epic** PR, derived from GitHub review data.
Epic PRs are rows in their own right — they carry a rework class their child specs
don't, and a ledger that samples only children reports zero for it.

**The metric that matters:** rounds-to-approval and the share of findings in the
top recurring class, both trending **down** across cycles. Flat or rising means the
upstream fixes landed at the wrong altitude — move them, don't add more.

**Ways per job** — the second number, on epic rows. Classes come from review findings, so an
added way to do a job that was approved in round one never appears in them, and it even
improves rounds-to-approval. So the epic-wrap job audit records `ways per job: <job> N→M`
for each job the epic touched. The target is flat or down. A rise with no approved
keep-ask behind it ([`asking-for-decisions.md`](../contributing/asking-for-decisions.md) →
"When approving adds a way to do a job") means the job check was skipped.

**A cycle may declare a different primary axis**, and several have. When it does, the
axis and its definition are declared in that cycle's own **Method** block, which is
authoritative for that entry — check it before reading any column against another
cycle's. The definition of a *round* has changed four times across the cycles; every
change is fenced where it happens.

**Feedback classes** — the closed set. Every finding gets exactly one:
`design-off` · `missed-edge-case` · `over-engineered` · `spec-ambiguity` ·
`philosophy-drift` · `docs-miss` · `stale-restatement` · `nit`.

**Reading labels** — non-exclusive, and **never** summed into a class distribution:
`overclaim` (prose, a comment or a test asserting more than the code does) and
`vacuous-assertion` (an assertion that passes for a reason unrelated to what it claims
to check). A reading label names a *shape* that cuts across the closed set; each
observation carrying one is also counted under exactly one official class, so a reading
total and a class total describe the same findings twice and must never be added
together. Introduced cycle 11, which is also where the distinction is argued.
`vacuous-assertion` is proposed for promotion to the closed set (cycle 11, fix B) and is
a reading label until the owner rules on it.

`stale-restatement` (added cycle 2) is the document-surface sibling of
`missed-edge-case`: a decision was corrected where it is *owned* and the surfaces
that **restate** it — a table, an index, a diagram, a completion criterion — still
carry the old answer. Kept separate because the fix differs: `missed-edge-case`
wants the case handled, `stale-restatement` wants the restatements converged.

---

## Cycles

One file per cycle in [`cycle-ledger/`](cycle-ledger/). Read this index first, then open only the
cycles you need: the one you are scoring against, and any whose claims or fixes it names.
A new cycle is a new `cycle-ledger/cycle-NN.md` (next number, two digits) plus a row here;
earlier cycle files are records and are not rewritten.

| Cycle | Epic / scope | File |
|---|---|---|
| 1 | delegation substrate (2026-07) | [`cycle-01.md`](cycle-ledger/cycle-01.md) |
| 2 | durable-jobs epic-spec (2026-08) | [`cycle-02.md`](cycle-ledger/cycle-02.md) |
| 3 | epic-lifecycle coordination (2026-08, in flight) | [`cycle-03.md`](cycle-ledger/cycle-03.md) |
| 4 | durable-jobs epic wrap (FIX-939) (2026-08-11) | [`cycle-04.md`](cycle-ledger/cycle-04.md) |
| 5 | declared-surface epic wrap (FIX-1127) (2026-08-12) | [`cycle-05.md`](cycle-ledger/cycle-05.md) |
| 6 | Conductor epic wrap (LAB-68) (2026-08-18) | [`cycle-06.md`](cycle-ledger/cycle-06.md) |
| 7 | flow-instances epic wrap (FIX-1320) (2026-09-08) | [`cycle-07.md`](cycle-ledger/cycle-07.md) |
| 8 | durable-storage-symmetry epic wrap (FIX-1157) (2026-08-28) | [`cycle-08.md`](cycle-ledger/cycle-08.md) |
| 9 | default-worker-kind epic wrap (FIX-1359) (2026-09-16) | [`cycle-09.md`](cycle-ledger/cycle-09.md) |
| 10 | W3 file-convention epic, mid-flight (FIX-1351) (2026-09-16) | [`cycle-10.md`](cycle-ledger/cycle-10.md) |
| 11 | honest-task-substrate epic wrap (FIX-980) (2026-09-10) | [`cycle-11.md`](cycle-ledger/cycle-11.md) |
| 12 | W3 file-convention epic wrap (FIX-1351) (2026-09-17) | [`cycle-12.md`](cycle-ledger/cycle-12.md) |
| 13 | W3 file-convention epic, third collection (FIX-1351) (2026-09-18) | [`cycle-13.md`](cycle-ledger/cycle-13.md) |
| 14 | W4 work-routing & package-cohesion epic wrap (FIX-1407) (2026-09-20) | [`cycle-14.md`](cycle-ledger/cycle-14.md) |
| 15 | remove-superseded-leftovers epic wrap (FIX-1208) (2026-09-22) | [`cycle-15.md`](cycle-ledger/cycle-15.md) |
| 16 | workforce plane isolation epic wrap (FIX-1528) (2026-09-24) | [`cycle-16.md`](cycle-ledger/cycle-16.md) |
| 17 | W5 Workforce release QA epic wrap (FIX-1457) (2026-09-24) | [`cycle-17.md`](cycle-ledger/cycle-17.md) |
| 18 | kitchen-sink rebuild / Workforce reference epic wrap (FIX-1455) (2026-09-24) | [`cycle-18.md`](cycle-ledger/cycle-18.md) |
| 19 | kitchen-sink support desk epic wrap (FIX-1592) (2026-09-29) | [`cycle-19.md`](cycle-ledger/cycle-19.md) |
| 20 | hard-gates-before-public-release epic wrap (FIX-1635) (2026-10-01) | [`cycle-20.md`](cycle-ledger/cycle-20.md) |
| 21 | Shift Manager lab shell epic wrap (FIX-1649) (2026-10-04) | [`cycle-21.md`](cycle-ledger/cycle-21.md) |
| 22 | Org primitives epic wrap (FIX-1650) (2026-10-06) | [`cycle-22.md`](cycle-ledger/cycle-22.md) |
| 23 | hand-offs epic wrap (FIX-1815) (2026-10-11) | [`cycle-23.md`](cycle-ledger/cycle-23.md) |
| 24 | shift-manager:dev develops Shift Manager and FSD, epic wrap (FIX-1903) (2026-10-14) | [`cycle-24.md`](cycle-ledger/cycle-24.md) |
| 25 | one task primitive epic wrap (FIX-2056) (2026-10-24) | [`cycle-25.md`](cycle-ledger/cycle-25.md) |
| 26 | one waiting-on-a-person epic wrap (FIX-2058) (2026-10-27) | [`cycle-26.md`](cycle-ledger/cycle-26.md) |
| 27 | harness subscription-usage epic wrap (FIX-2139) (2026-10-29) | [`cycle-27.md`](cycle-ledger/cycle-27.md) |
| 28 | coordination renames epic wrap (FIX-2071) (2026-10-30) | [`cycle-28.md`](cycle-ledger/cycle-28.md) |
| 29 | same pieces, different apps epic wrap (FIX-2152) (2026-10-30) | [`cycle-29.md`](cycle-ledger/cycle-29.md) |
| 30 | webhook routing epic wrap (FIX-2471) (2026-11-11) | [`cycle-30.md`](cycle-ledger/cycle-30.md) |
| 31 | Clean SDK epic wrap (FIX-2447) (2026-11-15) | [`cycle-31.md`](cycle-ledger/cycle-31.md) |
| 32 | push-channel epic wrap (FIX-2367) (2026-11-20) | [`cycle-32.md`](cycle-ledger/cycle-32.md) |
| 33 | smarter agents epic wrap (FIX-2490) (2026-12-06) | [`cycle-33.md`](cycle-ledger/cycle-33.md) |
| 34 | vocabulary glossary epic wrap (FIX-2600) (2026-12-07) | [`cycle-34.md`](cycle-ledger/cycle-34.md) |
| 35 | hooks epic wrap (FIX-3130) (2026-12-08) | [`cycle-35.md`](cycle-ledger/cycle-35.md) |
| 36 | coder selection epic wrap (FIX-2876) (2026-12-11) | [`cycle-36.md`](cycle-ledger/cycle-36.md) |
| 37 | Teammates 1.0 epic wrap (FIX-3151) (2026-12-13) | [`cycle-37.md`](cycle-ledger/cycle-37.md) |
| 38 | smaller task API epic wrap (FIX-3298) (2026-12-19) | [`cycle-38.md`](cycle-ledger/cycle-38.md) |
| 39 | Workstream Kit epic wrap (FIX-3307) (2026-12-29) | [`cycle-39.md`](cycle-ledger/cycle-39.md) |
