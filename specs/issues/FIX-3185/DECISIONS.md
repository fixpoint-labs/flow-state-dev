# FIX-3185 · Decisions

[Spec](SPEC.md) · **Decisions**

FIX-3185 covers a hook fill given in code. One call is this issue's. A fill from a plugin's
`hooks/` file is the epic's (see the note below D1).

## The tree

```mermaid
flowchart TD
  I["FIX-3185"] --> D1["D1 · judged after its kit installs, by what that kit's flows joined"]
  D1 -.->|"rejected · refuses a fill that rightly lands in one flow only"| X1["refuse in each flow's resolver"]
  D1 -.->|"rejected · a point another kit's flow declares still never runs"| X2["any block in the app declares it"]
  I -.->|"not decided here · epic D3 and ER-5"| N["a fill from a plugin's hooks file"]
```

<a name="d1"></a>
## D1 · A merged hook fill is judged after its kit installs, by whether one of that kit's flows joined it

| | |
|---|---|
| **Instead of** | (a) Refusing in `resolveHookFills`, flow by flow. (b) Asking whether any block anywhere in the app declares the point |
| **Because** | A kit hands one fill list to every flow it builds, and the resolver joins a fill to each flow that declares its point and skips the rest. Skipping in one flow is correct; the bug is skipping in all of them. Only the flows' resolved fills say that, and they exist only after `install`. (b) is wrong because a kit's fills reach only its own flows: a point another kit's flow declares still never runs |
| **Locks in** | The refusal rejects `ready()`, not `createFlowState()`. A fill is live when the resolver joined it in at least one flow that kit's `install` returned. A kit that installs no flows has no live fills |

![D1, when and how a fill that no flow runs is caught: after install, by what the flows resolved, chosen, beside refusing in each flow's resolver. Decides it: a fill that lands in one flow and not another. Price: fills are judged in two places, the resolver and one check after install](figures/d1-after-install.svg)

It comes down to a fill that lands in one flow and not another: per-flow refusal stops a working app.

**What would change my mind:** kits that hand each flow only the fills meant for it; then the
resolver could refuse on its own.

**A fill from a plugin's `hooks/` file (a note, not a decision here).** A file-sourced dead fill
follows epic D3 / ER-5 wherever the `hooks/` reader lands; the epic decides who builds it. The
`required` reading there is the epic's ER-5, widened from "no
slot" to "no flow declares the point". It is not a second `required`. Whether `record`'s
construction-time refusal of an unknown point applies to a file fill is that reader's call under
D3. FIX-3185 doesn't wait on FIX-3173 or that reader.

## Decided, not asked

- **Request points are live in any flow.** Every flow raises `requestStarted` and
  `requestFinished`, so a fill for one is dead only when its kit installs no flows.
- **One error, every dead fill, after the last install.** Dead fills from every kit are batched in
  one `FlowStateConfigError` among themselves, named per fill, with the slot's live points. A slot
  with no live point says "none". It is separate from `installKits`' folder-refusal error, which
  throws before any install runs, so the two can't be one error.
- **The existing hooks-slot tests whose `install` returns no flows** (`kits.test.ts` → "a hooks
  slot") get a flow that declares their points. They were checking merge order, not liveness.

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
- **One definition of "joined", shared with `resolveHookFills`.** The resolver has no record of
  joined or unjoined kit fills today: it appends each kit fill's block into the per-declaration
  lists and drops one that joins nothing. It gains that output (the kit fills each flow joined, or
  the ones it left unjoined); this is new work in core, counted in the debt. The check diffs that
  against the merged fills. Don't re-derive the join from `hookFills` / `lifecycleFills` in a
  second shape. Cursor thread 4880982477, Gitar thread 4881078136.
- **Run the check per kit, right after that kit's `install()`**: that kit's merged
  `<kit>.hooks` fills against the flows that install returned. `InstalledKits.flows` is flat today,
  so keep the kit-to-flows grouping at the install loop. Cursor thread 4880982492.
- **Use the `refuse(problems)` style**: gather `problems[]`, throw once, and name each fill with
  its `contribution.from` string. Don't extend the folder error block, whose prefix is
  folder-specific. Cursor thread 4880982497.
- **The origin is a new field on the merged fill**, set from `Pending.from` in `planKits`' hooks
  branch. Today the merged fill is `{ hook, at, block }` and `from` reaches only problem messages.
  Gitar thread 4880976016.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A warning on stderr instead of a refusal | A line nobody reads at start is how the bug hides today |
| Check at construction against the slot's points only | Already done; the silent case passes it |
| Owning the plugin-file case here (old D2: refused from code, reported from a file) | No merged spec owned the `hooks/` reader or a file-sourced mark, so this spec put a requirement on FIX-3173 that it doesn't carry. Cut in round 1 |

## How it got here

- **Draft**: written from the Linear issue, the epic's D3 and ER-5, and a characterization of
  `main`. The issue led with misspelled names; the code already refuses those, so the goal is
  the correctly spelled point no flow declares.
- **Round 1**: the Architect found that the plugin half rested on a `hooks/` reader no merged
  spec owned (comment 7604337569). The EM took option (b): code only, D2 cut to a note, the
  FIX-3175 closure claim dropped, and the wait on FIX-3173 removed. The epic's amendment adds
  FIX-3185's row. Gitar: the dead-fill error batches only among
  itself, after install, separate from the pre-install folder error (4880975847); the origin is a
  new field (4880976016). Cursor's three notes went to the implementer notes. D1 narrowed to one
  check per kit, against that kit's flows.
- **Round 2**: the Architect found the spec still assigned the `hooks/` reader to a child
  through an amendment that doesn't exist yet (comment 7604583385). The EM took its second
  option: the spec no longer says who builds the reader; the epic decides. Gitar found the
  resolver keeps no record of joined kit fills (4881078136): it gains that output, counted as new
  work, so the debt is a small add, not flat.
