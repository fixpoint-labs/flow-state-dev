# FIX-3185 · Decisions

[Spec](SPEC.md) · **Decisions**

Epic D3 and ER-5 decide that a plugin file with no slot is reported, not refused, and that
`required` is how a plugin asks for strict. Two calls are this issue's.

## The tree

```mermaid
flowchart TD
  I["FIX-3185"] --> D1["D1 · judged after install, by what the flows resolved"]
  D1 -.->|"rejected · refuses a fill that rightly lands in one flow only"| X1["refuse in each flow's resolver"]
  D1 -.->|"rejected · a point another kit's flow declares still never runs"| X2["any block in the app declares it"]
  I --> D2["D2 · refused from code, reported from a plugin file"]
  D2 -.->|"rejected · one plugin, apps with different flows"| X3["refused everywhere"]
```

<a name="d1"></a>
## D1 · A merged hook fill is judged after every kit installs, by whether some installed flow resolved it

| | |
|---|---|
| **Instead of** | (a) Refusing in `resolveHookFills`, flow by flow. (b) Asking whether any block anywhere in the app declares the point |
| **Because** | A kit hands one fill list to every flow it builds, and the resolver joins a fill to each flow that declares its point and skips the rest. Skipping in one flow is correct; the bug is skipping in all of them. Only the flows' resolved fills say that, and they exist only after `install`. (b) is wrong because a kit's fills reach only its own flows: a point another kit's flow declares still never runs |
| **Locks in** | The refusal rejects `ready()`, not `createFlowState()`: a fill is live when its block is in some installed flow's `hookFills` or `lifecycleFills` list for its hook. A kit that installs no flows has no live fills |

![D1, when and how a fill that no flow runs is caught: after install, by what the flows resolved, chosen, beside refusing in each flow's resolver. Decides it: a fill that lands in one flow and not another. Price: fills are judged in two places, the resolver and one check after install](figures/d1-after-install.svg)

It comes down to a fill that lands in one flow and not another: per-flow refusal stops a working app.

**What would change my mind:** kits that hand each flow only the fills meant for it; then the
resolver could refuse on its own.

<a name="d2"></a>
## D2 · A dead fill from code is refused; one from a plugin's `hooks/` file is an install-report line, unless `required`

| | |
|---|---|
| **Instead of** | Refusing every dead fill, plugin files included |
| **Because** | Epic D3: one plugin installs into apps with different slots and flows. A plugin's `taskSettled` fill in an app with no task board must not stop that app. An app or kit filling in code is writing for this app, so a dead fill there is a mistake. This holds for both kinds of dead fill from a file, an unknown point and a point no flow declares, so a misspelled `hooks/` file name is reported too, not refused at construction |
| **Locks in** | Every merged fill carries where it came from. The report line names the plugin, the file, the point, and the slot's live points. `required` on a plugin fill (ER-5) turns its line into a refusal |

![D2, what a dead fill does: refused from code and reported from a plugin file, chosen, beside refused everywhere. Decides it: one plugin installed in apps with different flows. Price: a typo in a hooks file name is a report line](figures/d2-code-or-file.svg)

It comes down to one plugin in apps with different flows: refusal would make each plugin per-app.

**What would change my mind:** apps that never differ in the flows they install; then a dead
plugin fill is always a typo.

## Decided, not asked

- **Request points are live in any flow.** Every flow raises `requestStarted` and
  `requestFinished`, so a fill for one is dead only when its kit installs no flows.
- **One error, every dead fill.** The refusals join `installKits`' one `FlowStateConfigError`,
  named per fill, with the slot's live points. A slot with no live point says "none".
- **The existing hooks-slot tests whose `install` returns no flows** (`kits.test.ts` → "a hooks
  slot") get a flow that declares their points. They were checking merge order, not liveness.
- **The plugin half lands when FIX-3173's `hooks/` reader does.** The code half can merge before it.
  FIX-3173's reader hands file fills to the slot merge marked as file-sourced, so `record`'s
  construction-time refusal of an unknown point applies to code only.

<a name="settled"></a>
## Settled

- **Today's behaviour, characterized** (POC `poc/characterize/today.test.ts`, run command in its
  header; all four pass on `main` at `f7c89de858`): a code fill for a point no flow declares
  starts the app and joins no list; the control, where a block declares the point, receives it;
  a misspelled point is refused at construction; an `.at("review")` fill rejects `ready()` in a
  second flow of the same kit that lacks a `review` block. The premise held. The issue's
  misspelling framing was narrowed to the case that is actually silent.

## Implementer notes

- `.at(name)`'s per-flow strictness (above) is out of scope. If D1's check makes it look
  inconsistent in review, file it; don't fold it in.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A warning on stderr instead of a refusal, from code | A line nobody reads at start is how the bug hides today |
| Check at construction against the slot's points only | Already done; the silent case passes it |

## How it got here

- **Draft**: written from the Linear issue, the epic's D3 and ER-5, and a characterization of
  `main`. The issue led with misspelled names; the code already refuses those, so the goal is
  the correctly spelled point no flow declares.
