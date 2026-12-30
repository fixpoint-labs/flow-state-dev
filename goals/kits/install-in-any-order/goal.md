# kits › it installs in any order

**Issue:** FIX-2626
**Outcome:** An app lists several kits in one list, in any order. Each kit gets what the kits that require it put in its slots, a kit's contribution carries what its own dependents gave it, and a file in the app's folder that no slot reads is named in the install report while the app starts (FIX-3166 D3, which supersedes FIX-2626 D2 here).
**Input:** The fixture kits in `fixture/kits.mts`: `b` declares a keyed slot (`entries`), a list slot (`order`) and a slot filled from `b/greeting.txt` in the app's folder, which the app names once as its folder scope; `c` requires `b`, declares its own list slot (`extras`) and builds its entry in `b` from it; `d` requires `c`, fills `c.extras` and `b`'s slots. The app (`fixture/fsdev.config.mts`) lists `[d, b, c]`. Also valid: a fourth kit with no slots, listed first.
**Signal:** Read through `fsdev run` against the fixture config.
- `a:served`: `b-flow`, `c-flow` and `d-flow` each answer.
- `a:entries`: `b`'s keyed slot holds `c`'s and `d`'s entries. `a:order`: `b`'s list is `[c, d]`.
- `a:chain`: `c`'s entry in `b` is `c carries [from d]`, built from what `d` put in `c`'s slot.
- `a:folder`: `b` reads `b/greeting.txt` from the app's folder beside the config.
- `b:stray`: a stray `notes.txt` beside `b/greeting.txt` leaves the app starting, and stderr lists it under `b/` in the install report.
- `b:duplicate`, `b:unrequired`: the app does not start, and stderr names `d` repeating `c`'s key, and kit `e` filling `b.order` without requiring `b`.
- `c:relative`: a relative folder scope (`B_FOLDER`), run from another directory, reads that directory's folder.
**Anti-game:** Assert on what the running app serves (the `b-flow` answer, read from the capture) and what it refuses (its exit code and stderr), never on what `defineKit` returns. The kits are never listed in requires order: that hides an install in list order. Every graded list is floored with `tell.over`, so an empty answer is CAN'T TELL.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/kits/install-in-any-order/run.mts`
**Controls:** each patches the engine (`flowstate/kits.ts`, or `folder/fill.ts` for `skip-unknown`) as the app loads it (`goals/lib/module-patch`), so nothing is written to the checkout.
- `GOAL_CONTROL=list-order`: installs in the listed order. Must fail `a:entries`, `a:order` and `a:chain` (and `b:duplicate`, since `d`'s repeat never merges).
- `GOAL_CONTROL=requires-first`: contributions run owners first, so `c` contributes before `d` and the app fill its slot. Must fail `a:chain`; it also fails `a:entries` and `a:order` (no leg isolates the chain: the same reordering empties `b`'s slots).
- `GOAL_CONTROL=skip-unknown`: the shared walk lists no file a slot does not read. Must fail `b:stray` only.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-11 | claude/fix-2626-impl (pre-push) | n/a | PASS | entries `{"c":"c carries [from d]","d":"from d"}`, order `["c","d"]`; the three refusals named; relative path read `hello from elsewhere` |
| 2026-11-11 | claude/fix-2626-impl (pre-push) | n/a | FAIL (expected) | `list-order`: a:entries `{"c":"c carries []"}`, a:order `["c"]`, a:chain, b:duplicate started |
| 2026-11-11 | claude/fix-2626-impl (pre-push) | n/a | FAIL (expected) | `requires-first`: a:entries `{}`, a:order `[]`, a:chain undefined, b:duplicate started |
| 2026-11-11 | claude/fix-2626-impl (pre-push) | n/a | FAIL (expected) | `skip-unknown`: b:stray started and answered |
| 2026-12-12 | fix/fix-3172 (pre-push) | n/a | PASS | moved off `directory` (FIX-3172): `b` fills a slot from `b/greeting.txt`; b:stray started, "no slot reads 1 file in …/stray/b: notes.txt"; relative scope read `hello from elsewhere` |
| 2026-12-12 | fix/fix-3172 (pre-push) | n/a | FAIL (expected) | `skip-unknown`: b:stray started with no report line |
| 2026-12-12 | fix/fix-3172 (pre-push) | n/a | FAIL (expected) | `list-order`: a:entries `{"c":"c carries []"}`, a:order `["c"]`, a:chain, b:duplicate started |
| 2026-12-12 | fix/fix-3172 (pre-push) | n/a | FAIL (expected) | `requires-first`: a:entries `{}`, a:order `[]`, a:chain undefined, b:duplicate started |
