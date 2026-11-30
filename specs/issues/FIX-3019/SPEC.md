# FIX-3019 · One run report, drawn one way, everywhere Teammates shows it

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **reviews a coding run whose report opens with a lead sentence** | The whole answer lands under a "WHAT CHANGED" label, its own `## What changed` heading bold beneath it, checks as plain bullets | The lead sentence, then What changed, Checks as check lines and Worth knowing, as for any run |
| **opens an ended coding task** | The answer can show three times: in the steps, again for each earlier round, and in the Result card at the bottom | The Result first, once, compact. The steps below hold this task's own work; each earlier round is one line ([Q1](DECISIONS.md#q1), [Q2](DECISIONS.md#q2)) |
| **opens a follow-up task** | Sees the root task's rounds and its "Task brief" lines again, with 24px headings | Sees this task's own work only; one line points to the earlier task ([Q1](DECISIONS.md#q1)) |
| **is asked to review, in the conversation or the popup** | The "Needs you" and "Waiting on you" cards draw the hold's prompt: goal, summary, commits and judge as one block of prose | A headline, the compact report and Review. The prompt text stays for the Inbox |
| **unfolds a finished task's line in the conversation** | The run's Markdown with document-size headings in a small card | The compact report |
| **builds on the registry's review card** (Shift Manager, Kitchen Sink, the Claude Code-style lab) | "The run's summary" is raw Markdown in a small scroll box | The compact report, from the same component Teammates uses, when the app passes the stop's review |

An old record, stored before this change, draws the same report from its stored text. Four
readers of one report format, and seven ways to draw it, are why one answer looks different, and
shows more than once, on one screen. This issue keeps the format and gives it one reader and one
view.

## The goal, and how we'll know it's met

**Anyone following a coding run in Teammates, or in an app built on the registry's review card,
sees its report drawn one way, with the same parts, order and type sizes on every surface and
only the density differing; sees the latest report once per screen, with the result first and
earlier rounds one click away; and gets the same for runs stored before this change.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner's words on Teammates' run output: "inconsistent", "repetitive and noisy", "the text sizes aren't consistent" ([FIX-3019](https://linear.app/fixpoint-labs/issue/FIX-3019)) |
| **Smaller, and rejected** | "Share one parser" or "make the echo filter fuzzy". Each fixes one symptom: the renderers keep their own sizes, and the unscoped feed still shows every round's answer |
| **Bigger, and not this issue's** | Wrong Files and commits counts ([FIX-3018](https://linear.app/fixpoint-labs/issue/FIX-3018)). An untitled task's title ([FIX-3020](https://linear.app/fixpoint-labs/issue/FIX-3020)). Asking the harness for the report as data instead of Markdown (the contract stays) |
| **Not done if** | Only the review popup is fixed · a repeat is hidden by matching text · the repeat is gone because the feed, or the earlier rounds, are gone · every surface draws the same raw Markdown, identical but not a report · the Result is still below the steps · an old record draws raw Markdown · a registry copy differs from the registry · a final message past 8,000 characters loses its report |

```mermaid
flowchart LR
  I["a real run's final message · two rounds · a follow-up · an old record"] --> S["six surfaces and the feed · drawn by the lab's screen"]
  S -->|"the fixture's parts on each · latest once · result first · body-size headings"| P["PASS · goal met"]
  C["control · the feed reads the whole run session"] -.-> S
  S -.->|"under the control"| F["must FAIL · shown-once"]
```

The check counts what the screens draw against the fixture's own sections, and measures sizes in
a real browser; it never reads what the parser returned.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-run-report-shows-once/`, new, for the parts: the lab's screen (`goals/teammates-lab/screen.mts`, extended to mount the popup, the waiting cards and the conversation line) plus the registry `ReviewHold` as Shift Manager mounts it. Sizes are not a new check: FIX-2783's `goals/design-system/labs-read-one-type-scale/` is extended, its Teammates views gaining these surfaces and a signal **d**. Run: `pnpm tsx goals/teammates-lab/a-run-report-shows-once/run.mts`, then that goal with `GOAL_ONLY=teammates`. Model: none; the input is a captured real run. Run by the implementer at completion; verdicts on the last implementation PR |
| **Signal** | **one-way:** the six surfaces (1 review popup, 2 Result card, 3 "Waiting on you" card, 4 "Needs you" card, 5 unfolded conversation line, all Teammates; 6 the registry `ReviewHold`) each draw the fixture's own parts (lead, What changed, each check, each note, "Next steps") in its order; only density differs. **shown-once:** the latest round's What changed text appears exactly once on each screen: ended popup, review popup, a follow-up's popup. **reachable:** the ended popup draws this task's steps, one line per earlier round that opens that round's report, and one line for the earlier task. **result-first:** the Result sits above the steps. **old-record:** a record stored in today's shape draws the same parts. **sizes**, in the type-scale goal: its signal **a** now covers the report's body on every surface (16px, the body step), and a new **d**: no heading inside drawn Markdown computes larger than the body around it; the card title is exempt |
| **Input** | Captured from a real Teammates coding run by the implementer, kept under `fixtures/`: a final message with a lead sentence and a "Next steps" section, a revise round, a follow-up on the same session, a final message past 8,000 characters, and a review stop and output written by today's `main` (one of them long). Seeded through the lab's scripted harness, so the run path is real and model-free. A report with no lead, and an answer with no report headings, must pass too |
| **Anti-game** | Grade drawn text and computed sizes, never `runReport`'s output or class names. Parts are graded against the fixture's sections, so a raw blob or an empty card fails. The rounds' answers differ and the stored answer is cut, so matching text can't hide a repeat. The old record is written by today's code, with today's head cut |
| **Control that must fail** | `GOAL_CONTROL=whole-session-feed` (the feed reads every item of the run session) must FAIL *shown-once*. `GOAL_CONTROL=split-by-request` (rounds split at the request, not at review stops) must FAIL *shown-once* on the revise fixture. `GOAL_CONTROL=head-cut` (the answer's cut keeps the head, as today) must FAIL *one-way* on the long-message fixture. `main` at the commit that merges #5937 must FAIL *one-way*, and the type-scale goal's **d** |

## What changes

```mermaid
flowchart LR
  subgraph Before
    A1["final message"] -->|"cut at 8,000"| A2["answer · output, stop, board, prompt"]
    A2 --> P1["runReport · wholeReport · answerBlocks · reviewPromptParts"]
    P1 --> V1["ReviewBody · RunAnswer · HoldPrompt"]
    A2 --> V2["result line · feed · ReviewHold · raw Markdown"]
  end
  subgraph After
    B1["final message"] -->|"cut that keeps the end"| B2["answer · output, stop, board"]
    B2 -->|"runReport · reviewDetail, board view"| B5["report"]
    B5 --> B3["RunReportView · full"]
    B5 --> B4["RunReportView · compact"]
  end
```

Before, the text is carried four ways, read four ways, and drawn seven ways. After, it is cut so
the report survives, read by one reader in the two harness-manager views every screen already
uses, and drawn by one registry component in two densities. Nothing new is stored.

**What a screen writes, the Result card:**

```diff
- {answer ? <RunAnswer answer={answer} report={coding} checks={checks} /> : null}
+ {report ? <RunReportView report={report} checks={checks} density="compact" />
+   : answer ? <MarkdownText compact text={answer} /> : null}
```

**What harness-manager reads, and how it cuts:**

```diff
  interface RunReport {
+   lead: string | null;                                // prose before the first report heading
    changed: string | null;
    checks: RunReportCheck[];
    notes: string[];
+   extra: Array<{ heading: string; text: string }>;    // any other section, in order
  }
  interface ReviewDetail {                              // and the board view's task
    answer?: string | null;
+   report?: RunReport | null;                          // runReport(answer), when read
  }
- answer: handle.finalMessage.slice(0, MAX_ANSWER_CHARS)          // manager.ts, twice
+ answer: stopAnswer(handle.finalMessage)                           // keeps a long message's end
```

**Docs:** update the UI components reference (`apps/docs/docs/reference/ui-components.md`) and
`packages/ui/README.md`: a new `run-report` entry, `review-hold` drawing it, `MarkdownText`'s
`compact`, and when to use `RunChecks` (checks with no report) instead. Update
`apps/docs/docs/reference/harness-runs.md` for `report` on the coding board's task and for a long
answer keeping its end, and the harness-manager README for the run report (`runReport`, `lead`,
`extra`, `reviewDetail`'s `report`). No new page.

## How the report reaches a screen

```mermaid
flowchart LR
  R["coding run settles"] -->|"stopAnswer keeps the end"| O["answer · output, review stop"]
  O -->|"runReport, when read"| D["reviewDetail · coding board view"]
  D --> T["Teammates · five surfaces"]
  D --> G["registry ReviewHold · apps that pass the review"]
  T --> V["RunReportView"]
  G --> V
```

Both views are harness-manager's, and every card already gets its review from them, so no app
and no registry component parses an answer. An old record is read the same way.

## What stays as it is

- The report contract, `RUN_REPORT_ASK`, and its three headings.
- The raw `answer` and its 8,000-character size: the judge, the Inbox and the model read it, and a
  non-coding task shows it whole. Only which part a long message keeps changes.
- The hold's schema and the review prompt's text, which the Inbox and notifications read.
- The review popup's verdict card, check lines with Request fix, notes with Follow-up, Files,
  commits, the original request and the "How it got there" fold.
- #5937's recorded `checks` on the output and the board's detail.
- The review popup's foot (Accept, landing, Request changes): `RunReportView` leaves it as an
  empty slot, filled by today's `ReviewFooter` until FIX-3023 reshapes it.
- Files and commits counts, which FIX-3018 corrects first.

Written against #5937 at `a84ace650`. The reader, renderer and removal counts are re-derived when
it merges, before the first implementation PR.
- An app that draws a review stop without passing its review (Kitchen Sink's and Shift Manager's
  `SuspensionCard`) keeps drawing the prompt.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `harness-manager` mechanism: `runReport` and `RUN_REPORT_ASK` | **Extends.** Tolerant of a lead and other sections (`lead`, `extra`). It becomes the only reader, called by `reviewDetail` and the coding board view |
| The answer's cut, `slice(0, MAX_ANSWER_CHARS)` at manager.ts 3361 and 3571 | **Extends** into one `stopAnswer` helper both writers call, keeping a long message's end, where the report is |
| What draws a run's report, across packages | **Seven ways today:** `ReviewBody`, `RunAnswer` and `HoldPrompt` (Teammates, with #5937), the popup's hold prompt, the conversation line, the feed's message line, the registry's `ReviewHold`. This would be the eighth, so it **replaces** all seven. Searched `answer`, `report`, `summary`, `prompt`, `MarkdownText` across `labs/`, `apps/`, `packages/shift-manager` and the registry |
| What reads the report format | **Four readers:** `runReport`, Teammates' `wholeReport`, #5937's `answerBlocks` and `reviewPromptParts`. Three are **removed** |
| FIX-2989's `withoutEchoedAnswer` (#5869) | **Superseded in part.** The text-equality echo filter goes; the feed is scoped to the task. Its line fold and centred popup are kept |
| PR #5937 (open): `RunAnswer` compact, `HoldPrompt`, recorded `checks` | **Superseded in part.** Its views and parsers are replaced; its `checks` field is built on. Builds start after it merges |
| Registry `RunChecks` and `RunCheck` | **Builds on.** The report view takes recorded checks in the same type, drawn before the run's own. `RunChecks` stays for surfaces with no report |
| Registry `MarkdownText` | **Extends** with `compact`: headings at body size, Teammates' `PROSE` rules moved into it |
| `conversationLines`, `useTaskWork` (FIX-2848), registry `groupItemsByRequest` | **Builds on.** The popup filters the feed to the task's requests; rounds split at review stops |
| FIX-2783's lab type scale | **Builds on.** The four levels use its tokens |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `report` on `ReviewDetail` and the board's task, read when read | `answer` on the same views ([D1](DECISIONS.md#d1)) | Not stored: `runReport(answer)` in the views apps already call, so a card never parses |
| `lead` and `extra` on `RunReport` | `runReport`'s rule that lead prose joins What changed | Extends the one reader so #5937's tolerant reading has one home |
| Registry `run-report` (`RunReportView`, full and compact, parts exported) | Teammates' `ReportSections` and `CheckChips`, registry `RunChecks` | Moved from Teammates, not new; the registry copy is what four apps share |
| Registry `RunReport` type | harness-manager's `RunReport` | The registry spells its own types, as its `ReviewDetail` does |
| A round line and an earlier-task line in the popup | `groupItemsByRequest`, Teammates' `Fold` | Composed from them in the app ([Q1](DECISIONS.md#q1)) |
| `report` on a board task waiting on a review | The board's `detail`, filled only for the open popup's ended task | The waiting cards need the report while the task waits, without a read per card; read the same way |

| The debt | |
|---|---|
| **Removes** | `wholeReport`, `answerBlocks`, `reviewPromptParts`, `withoutEchoedAnswer`, `RunAnswer`, `HoldPrompt`, `ReportSections`, `CheckChips` and `PROSE` from Teammates; `ReviewHold`'s raw summary box; document-size headings in cards; Teammates' drifted `message-response` copy |
| **Adds** | `stopAnswer`, one cut in place of two. A structural `RunReport` in the registry, by its convention. No stored field, no dual-read |
| **Leaves** | The review prompt still serializes the review as prose for the Inbox; nothing parses it after this. An old stop whose report was past the head cut draws its cut answer compactly, as today. Files and commits counts: FIX-3018 |

**Net: down.** Three readers, six renderers, two cuts and the echo filter go; one cut helper and
one registry component come.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one report view on every
Teammates surface and the registry card, the latest report once per screen, result first, earlier
rounds one click away. If wrong: we polish one popup and the owner still sees copies elsewhere.

**[The debt](#whats-already-here-and-the-debt), net down:** three readers and six renderers go;
one cut helper and one registry component come. If wrong: a component with one real user.

1. **[D1](DECISIONS.md#d1) · harness-manager reads the report when it is read, from an answer
   whose cut keeps the message's end.** Nothing is stored. If wrong: a card handed raw stop data
   would need a reader of its own.

**Open:** [Q1](DECISIONS.md#q1), how earlier rounds and chain tasks show in the feed (rec: one
line each), and [Q2](DECISIONS.md#q2), result first for every ended task (rec: yes). Q1 is the one
to weigh. Merging this spec accepts the recommendations.

Feature · `harness-manager` + `ui` registry + `labs/teammates` (re-copies in three apps) · medium
· no epic · three PRs, after FIX-3018 (#5963) and #5937 merge; FIX-3023 builds on it
