# WEEKLY-2026-12-16 · Weekly review: 2026-12-16 to 2026-12-23

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **reads the mechanism list for how workers talk** | Is told a message can ask for a reply, and `sendMessage({ wait })` parks | Is told `tell` is news, and `askSession` waits |
| **reads the mechanism list for a task that is not moving** | Is told a filer's hold is status `held` | Is told the status is `waiting`, and the holds say why |
| **reads `mixins.md` while fencing mixin tools** | Is told `createTaskToolsMixin` contributes ten tools | Is told the filer mixin contributes four tools |
| **opens Shift Manager's coordinator** | Reads runs going across N workstreams, a count of owner sessions | Reads the same runs across N sessions |
| **writes a mechanism row that names `replyRequested`** | The tell sweep stays green | The sweep fails on that name |

The rest of the week is in [the report](assets/weekly-review.md).

## The goal, and how we'll know it's met

**A person who follows the mechanism list, `mixins.md`, or Shift Manager's running summary is told the verbs, status, tool count, and word the code now has.**

| Is it the right goal? | |
|---|---|
| **The real need** | The week replaced several verbs with one each, and coined *workstream*. A reader who follows the old sentences puts the old shape back |
| **Smaller, and rejected** | Edit only the mechanism clauses. `mixins.md` and Shift Manager still teach the old shape |
| **Bigger, and not this issue's** | Plugin PRs, *Code with*, `userSession`, the kit closure, and the three open weekly specs. Each has an owner in the report |
| **Not done if** | A sentence is deleted · the sweep still skips `mechanisms.yaml` · Shift Manager still prints workstream for sessions · the check only asserts a file edit |

```mermaid
flowchart LR
  N["four files · the old sentence"] --> G["the check"]
  G -->|"none of the needles"| P["PASS"]
  C["control · today's main"] -.-> G
  G -.->|"under the control"| F["must FAIL · the old sentences"]
```

The check reads the files. Today's main must fail.

| How we verify | |
|---|---|
| **Goal check** | `node specs/issues/WEEKLY-2026-12-16/poc/stale-grounding/check.mjs`. No model. Implementer runs it. Verdict in the implementation PR |
| **Signal** | The script prints `PASS` and exits 0. A mechanism row that names `replyRequested` fails the tell-names sweep |
| **Input** | The script's needles. A planted `replyRequested` in `mechanisms.yaml` must fail too |
| **Anti-game** | Do not pass by deleting the rows or silencing the coordinator line |
| **Control that must fail** | Today's `main`: `FAIL` and exit 1. Show that FAIL before the PASS |

## What changes

![Two columns. Today the mechanism list says replyRequested and status held, mixins.md says ten tools, and Shift Manager counts workstreams. After, the list says tell and waiting, mixins.md says four tools, and Shift Manager counts sessions.](figures/grounding.svg)

Same four surfaces. Left is today. Right is what the code already enforces. No config a person writes changes shape.

The mechanism rows match the code FIX-3298 shipped:

```diff
- the filer's (status held)
+ waiting, beside the holds that say why
- A message that asks for a reply (replyRequested, or wait to wait for it in the turn)
+ tell is news and wants no reply. askSession is the question that waits
- holdTaskForUser
+ the suspension mirrored as one hold, beside askUser
```

`mixins.md` says four filer tools. Worker messaging comes from the tell mixin. An action still adds `retryTask`.

Shift Manager's `shiftSummary` counts sessions. The coordinator sentence, the field, `data-workstreams`, and the two tests change with it. The gap line "Also post to the workstream" is a different leftover and stays out of this count.

The tell-names sweep in [`glossary.mjs`](../../../docs/contributing/glossary.mjs) also reads `docs/mechanisms/mechanisms.yaml`.

**Docs:** edits `mixins.md` and `mechanisms.yaml`. No new page. No `apps/docs` edit.

## What stays as it is

- `tell`, `askUser`, `askSession`, `waiting`, and the four filer tools stay as shipped.
- `sendMessage` stays the delivery function.
- The workstreams kit keeps the word *workstream*.
- Shift Manager's other screens stay.
- Open weekly specs, plugin PRs, FIX-3351, FIX-3349, and FIX-3316 stay with their owners.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **`tell`.** `keys.ts`. `replyRequested` and `wait` are refused | **Kept.** The mechanism row is rewritten to it |
| **`waiting`.** `task-status.ts`. `held` is not a status | **Kept.** The `task` row is rewritten to it |
| **Four filer tools.** `task-tools-mixin.ts:2141` | **Kept.** `mixins.md` is rewritten to that count |
| **Workstream.** Glossary rewrite, FIX-3309 | **Kept.** The coordinator names sessions |
| **Tell-names sweep.** `glossary.mjs` | **Extends.** Also reads `docs/mechanisms/mechanisms.yaml` |
| [FIX-3298](../../epics/FIX-3298/SPEC.md) *Not done if* | **Kept.** This finishes the sentences those names left in the grounding |
| [FIX-3309](../FIX-3309/SPEC.md) glossary rewrite of *Workstream* | **Kept.** Shift Manager's count uses a word the glossary no longer gives it |
| Open weekly specs 12-09, 12-02, and [WEEKLY-2026-11-25](../WEEKLY-2026-11-25/SPEC.md) | **Left.** Their findings stay theirs |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| None. Searched `mechanisms.yaml` for `worker-messages`, `task`, `suspension`, `workstream` | `worker-messages` · `tell` and `askSession`; `task` · `waiting`; `workstream` · the kit | Each item rewrites a sentence to the row that already won. No new export |

| The debt | |
|---|---|
| **Removes** | Four mechanism clauses and one architecture sentence that teach the pre-epic API. One Shift Manager count that uses *workstream* for sessions |
| **Adds** | Nothing. The sweep reads one file it did not read |
| **Leaves** | The other notes in [the report](assets/weekly-review.md): the plugin test-host copies, #6581, *Code with*, `userSession`, the closure goal, and the three open weekly specs |

**Net: down.** Five sentences that disagree with the code go. No API is added.

## Sign off

**The goal, at that size.** If wrong: the rows are deleted and the list stops saying how workers talk, or Shift Manager stops saying how many sessions run.

**The debt: net down.** The old sentences go. The sweep gains `mechanisms.yaml`. If wrong: a later row can teach `replyRequested` and stay green.

**Open: none.** FIX-3298 and FIX-3309 already chose the verbs, the status, and the word. The calls that follow are in [Decisions](DECISIONS.md) → *Decided, not asked*.

## The facts line

Improvement · contributor docs, shift-manager · small · no epic. Full week: [the report](assets/weekly-review.md).
