# kits › it fills slots from files

**Issue:** FIX-3171
**Outcome:** A kit names its files on a slot, and every folder in scope fills it: the user's own `.flow-state/` and the repo's, and the enabled plugins in each. The repo's folder wins a shared key. A file no slot reads is a report line, grouped by folder with a count, printed with no terminal. A required fill with no slot, a required slot with no fill and a reader that rejects stop the app, naming what is wrong. A folder nobody trusted, a plugin nobody enabled, and a reader reaching outside its folder load nothing. A `hooks/` file fills a hook point the flow runs; a fill for a point no flow runs is a report line, and stops the app only when its plugin requires the file.
**Input:** The fixture host (`fixture/fsdev.config.mts`) hands `createFlowState` two scopes, built per leg in a temp folder: a user `.flow-state/` (`notes/mine.md`, `notes/shared.md`) and a repo's (`notes/shared.md`, `notes/repo.md`, a stray `drafts/stray.txt`, `settings.json`, a plugin `add` enabled and one copied in by hand). The enable is the engine's `treeHash` of the enabled plugin, as `add` records it. The kit (`fixture/kits.mts`) has one keyed slot, `notes/*.md`; its reader asks for a neighbour named on a `see:` line. It also has a hooks slot filled from `hooks/*.json` (`{ <point>: <label> }`), and its flow declares `noted` only. Held out: a third scope, or a list slot, must pass too.
**Signal:** Read through `fsdev run notes-flow read`, stdout and stdin not a terminal.
- `a:fills`: the slot holds the user scope's `mine`, the repo's `repo`, the enabled plugin's `from-plugin`, and `shared` as the repo wrote it.
- `a:report`: stderr names `stray.txt` under its `drafts` folder with a count.
- `b:required-slot`, `b:required-fill`, `b:reject`: the app does not start, and stderr names the required slot, the plugin's required file, and the reader's error with its file.
- `c:not-enabled`: the hand-copied plugin fills nothing and stderr lists it as not enabled.
- `c:untrusted`, `c:no-trust`: with `trusted` answering no, and with it omitted, only the user scope fills, and stderr lists the repo's folder as not trusted.
- `c:escape`: a reader asking for `../../outside.md`, and a link under the folder pointing at it, stop the app naming the path; the outside file's text reaches nothing.
- `d:fills`: the repo's `hooks/stamp.json` and the enabled plugin's `hooks/plug.json` both fill `noted`, both run, and each fill names its file.
- `d:report`: a fill for `quiet` (no flow declares it) and for `notd` (the slot doesn't take it) never run, and stderr lists each; the app starts.
- `d:required`: the plugin's `package.json` → `flowState` requires `hooks/plug.json`, which fills only `quiet`: the app does not start, and stderr names the file and the point.
**Anti-game:** Assert on what the running app serves (read from the capture), its exit code and its stderr. Never on the walk's return value or a mocked file system. Every graded list is floored with `tell.over`, so an empty answer is CAN'T TELL. The enabled plugin must fill in the same run the copied one must not, so a gate that refuses every plugin fails `a:fills`.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/kits/slots-fill-from-files/run.mts`
**Controls:** each patches the engine as the app loads it (`goals/lib/module-patch`), so nothing is written to the checkout.
- `GOAL_CONTROL=no-required`: `required` is ignored, on a slot and on a plugin's files. Must fail `b:required-slot`, `b:required-fill` and `d:required`.
- `GOAL_CONTROL=ignore-gate`: every folder scope is trusted and every plugin enabled. Must fail `c:untrusted`, `c:not-enabled` and `c:no-trust`.
- `GOAL_CONTROL=unconfined-neighbour`: a neighbour is read wherever the reader points, listed or not. Must fail `c:escape`.
- `GOAL_CONTROL=no-walk`: the host's folders never reach the kits, as on `main` before this change. Must fail `a:fills`; with nothing filled, it also fails `a:report`, `b:required-fill`, `b:reject`, `c:not-enabled`, `c:untrusted`, `c:no-trust`, `c:escape`, `d:fills`, `d:report` and `d:required`.
- `GOAL_CONTROL=no-hook-files`: a hooks slot is never filled from files, as after #6342. Must fail `d:fills`, `d:report` and `d:required`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-10 | fix/fix-3171 (pre-push) | n/a | PASS | keys `mine, shared, repo, from-plugin`, `shared` from the repo; stray named with a count; `copied` not enabled; untrusted and omitted trust fill only the user scope; three refusals and two escapes named |
| 2026-12-10 | fix/fix-3171 (pre-push) | n/a | FAIL (expected) | `no-required`: b:required-slot and b:required-fill started |
| 2026-12-10 | fix/fix-3171 (pre-push) | n/a | FAIL (expected) | `ignore-gate`: c:not-enabled filled `copied`; c:untrusted and c:no-trust filled the repo's notes |
| 2026-12-10 | fix/fix-3171 (pre-push) | n/a | FAIL (expected) | `unconfined-neighbour`: c:escape (..) started, `SECRET-OUTSIDE` in the fill |
| 2026-12-10 | fix/fix-3171 (pre-push) | n/a | FAIL (expected) | `no-walk`: a:fills `{}` (and every other leg) |
| 2026-12-11 | fix/fix-3171-hooks (pre-push) | n/a | PASS | every earlier leg as before; `d`: `from-folder` and `from-plugin` ran, each naming its file; `quiet` and `notd` listed as never running; the required dead fill refused by name |
| 2026-12-11 | fix/fix-3171-hooks (pre-push) | n/a | FAIL (expected) | `no-required`: b:required-slot, b:required-fill and d:required started |
| 2026-12-11 | fix/fix-3171-hooks (pre-push) | n/a | FAIL (expected) | `ignore-gate`: c:not-enabled filled `copied`; c:untrusted and c:no-trust filled the repo's notes. Control fixed here: it threw "Cannot access 'hash'" before reaching the gate |
| 2026-12-11 | fix/fix-3171-hooks (pre-push) | n/a | FAIL (expected) | `unconfined-neighbour`: c:escape (..) started, `SECRET-OUTSIDE` in the fill. Control fixed here: on `main` it passed, since the listed-file check refused the neighbour |
| 2026-12-11 | fix/fix-3171-hooks (pre-push) | n/a | FAIL (expected) | `no-walk`: a:fills and every other leg |
| 2026-12-11 | fix/fix-3171-hooks (pre-push) | n/a | FAIL (expected) | `no-hook-files`: d:fills ran nothing, d:report listed nothing, d:required refused for a file no slot reads, not the dead point |
| 2026-12-11 | fix/fix-3185 (pre-push) | n/a | PASS | every leg as before; `d:required` now also names the points the kit's flows declare (`"noted"`), as every dead hook fill does after FIX-3185 |
| 2026-12-11 | fix/fix-3185 (pre-push) | n/a | FAIL (expected) | `no-required` (its third patch re-pointed at `if (given.required) problems.push`): b:required-slot, b:required-fill and d:required started; `no-hook-files`: d:fills, d:report and d:required red |
