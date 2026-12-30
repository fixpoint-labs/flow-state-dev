# FIX-1792 · Evolution

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md) · [Docs](DOCS.md) · **Evolution**

The mailbox-file designs this issue removes or changes. The epic's lineage
([epic EVOLUTION](../../epics/FIX-1786/EVOLUTION.md)) covers the mailbox boards and claims at set
level; FIX-1791's covers routing and the wake. This is the file, the board and the task-tool detail.

| Prior intent and precise source | Treatment | Reason / evidence | Replacement | Compatibility |
|---|---|---|---|---|
| A mailbox is declared in `teams/<team>/mailboxes/<name>/MAILBOX.md`, its frontmatter carried verbatim; `packages/workforce/src/loader/read-mailboxes-directory.ts` header, and its closed key list in `mailbox-binder.ts` (`DECLARABLE_KEYS`) | **Superseded** | One way to declare a worker ([epic ER-6](../../epics/FIX-1786/BUSINESS-RULES.md#what-a-team-gets-and-what-it-doesnt)) | A `WORKER.md` on the coordinator flow; BR-1, BR-7 | None: every file is converted and its old file deleted; nothing reads or refuses one ([D2](DECISIONS.md#d2)) |
| A mailbox declares durable boards by name, each an org-scoped ledger minted `<id>.<board>`; FIX-1385 (no retained spec; [Linear](https://linear.app/fixpoint-labs/issue/FIX-1385)), `mailbox/mailbox-board.ts` | **Superseded** | The shape the epic removes ([epic D5](../../epics/FIX-1786/DECISIONS.md#d5)) | The conversation's board (FIX-1794) or a workstream (FIX-1793); [D1](DECISIONS.md#d1) | None: old rows are dropped ([D2](DECISIONS.md#d2)) |
| `boardActions: true` exposes a mailbox board's task tools as mailbox actions; [FIX-1629 D1](../FIX-1629/DECISIONS.md#d1) | **Superseded in part** | A session has the task tools when its worker's `delegates:` include one that can take a task (product owner, 2026-10-07) | `taskToolActions(<board id>, resolver, roster)` beside `createTaskToolsMixin(resolver, roster)`; the DevTool keeps changing a task through the flow's own actions, as D1 decided | None: the key goes with the file |
| A seat's kind composes `mailboxBoardTaskTools(board)`, the eight task tools over one mailbox board; `packages/workforce/src/mailbox/mailbox-board.ts` | **Removed** | No mailbox boards remain | Orchestration's `createTaskToolsMixin(resolver, roster)` directly, with the session's board as the resolver (FIX-1802's wiring of the existing task tools) | None |
| Kitchen-sink's specialists file a case onto the mailbox's own board through its `fileTask`; [FIX-1611 D2](../FIX-1611/DECISIONS.md#d2) | **Superseded** | The product owner removed kitchen-sink's escalation feature (2026-10-06); Shift Manager proves Workforce now | None; BR-14 | None: its rows are dropped (D2) |
| Data and files from before the channel rename are refused by name until 1.0, and in-repo labs reset their stores; [FIX-1748 D1](https://github.com/fixpoint-labs/flow-state-dev/blob/aa9123f8018f10e39df5ddae4e8fc6408b563533/specs/issues/FIX-1748/DECISIONS.md#d1) | **Superseded** | No backwards support of any kind while there are no consumers (product owner, 2026-10-07); kept, the refusal would point at `MAILBOX.md`, which no longer exists | None; [D2](DECISIONS.md#d2) | None: `PRE_RENAME_NAMES` and its refusals go in P4 |
| In Shift Manager a workstream stays a workstream and "mailbox" names its conversation; [FIX-1748 D3](https://github.com/fixpoint-labs/flow-state-dev/blob/aa9123f8018f10e39df5ddae4e8fc6408b563533/specs/issues/FIX-1748/DECISIONS.md#d3) | **Superseded** | A workstream is an entry and its lead's session (FIX-1793) | S7, S8 | None |
| A project lists its workstreams by mailbox id, and a claim holds each; [FIX-1718 D1](https://github.com/fixpoint-labs/flow-state-dev/blob/aa9123f8018f10e39df5ddae4e8fc6408b563533/specs/issues/FIX-1718/DECISIONS.md#d1), kept deprecated by [FIX-1793](../FIX-1793/DECISIONS.md#decided-not-asked) | **Removed** | The epic moved their removal here | Workstream entries (FIX-1793), the DevTeam's led by the EM; BR-16 | None: claim rows and lists are dropped (BR-18) |
| A tree declares mailbox kinds in `flows/mailboxes/`, rendered as `mailboxKinds`; `CODE_SLOTS` in `packages/workforce/src/codegen/discover.ts` | **Superseded** | No mailbox kinds remain | `flows/workers/` and the worker-flow list ([FIX-1789](../FIX-1789/SPEC.md)) | None: the slot goes, and nothing reads or refuses the folder (BR-4) |
| The inventory keeps mailbox and membership rows; `inventory/collections.ts` header | **Removed** | Who a coordinator hands work to is its delegate read (FIX-1791) | None | None: rows are dropped (BR-18) |
| The epic's upgrade draft: "`routing:`, `flow:` unchanged"; [epic DOCS](../../epics/FIX-1786/DOCS.md#create--appsdocsdocsworkforceupgradingmd--from-mailboxmd-to-workermd), and the concept's table | **Withdrawn** | No upgrade page while there are no consumers ([D2](DECISIONS.md#d2)); FIX-1791's pinned routing values made its table wrong anyway | The conversion, key by key, in [DECISIONS](DECISIONS.md#decided-not-asked), applied to the repo's own files | None; unpublished |

None of these is wholly gone until P4. Re-check each against `main` before building: FIX-1791,
FIX-1793 and FIX-1794 change the parts this issue converts onto.

<a name="amendment-cross-spec"></a>
## Amended after merge (cross-spec alignment, 2026-10-07)

**The alignment.** Reading the epic's merged child specs against each other found places where
siblings read two ways. Each was an engineering call, made under decisions already taken, and
recorded in the epic's [How it got here](../../epics/FIX-1786/DECISIONS.md#how-it-got-here). This
spec changed:

| What | Treatment | Why | What is retained |
|---|---|---|---|
| BR-15, S7 and D1's note: the seed opens Storefront's workstreams as "the lab's member" | **Amended**: as `LAB_USERS.member`, not the owner, and the closure doesn't rely on them | FIX-1797's owner opens her own `feature` (its b5); her coordinator hands work only to her own workstreams (FIX-1793 BR-25) | The seed itself |
| The sketch: the task tools come from the file's delegates | **Amended**: from the session's delegates, read per call | The grant reads the list the assignee check reads (FIX-1802 S2, FIX-1794 T1) | — |
| S9: discovery's `mailboxes` domain removed | **Retained**, now counted | A Layer 1 public removal; epic D3 counts it (ER-22) | S9 as written |
