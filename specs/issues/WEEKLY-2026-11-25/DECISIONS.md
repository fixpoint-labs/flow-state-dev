# WEEKLY-2026-11-25 · Decisions

[Spec](SPEC.md) · **Decisions**

The fix has one shape. Nothing here is a sign-off decision. The tree records that, and what was considered and set aside.

## The tree

```mermaid
flowchart TD
  I["WEEKLY-2026-11-25"] --> K["drop the report message by round position"]
  K -.->|"rejected"| M["keep the text match and widen it"]
```

Solid edges are the direction. The dashed edge is the match this week already rejected.

## Decided, not asked

- **The drop stays on the latest round only**, and only when the result or the review is already on top. Earlier rounds already drop their report message without a text match. The change makes the result path follow that rule.
- **The convergence point is the one function that builds the popup's items.** Both the result path and the review path pass through it. A second filter beside it would be the same bug again.
- **No new name.** The round reader and the report reader keep the names they have.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Widen the match until a cut answer counts | [FIX-3019](../FIX-3019/DECISIONS.md) dropped a prefix match for this reason. A wider match is the same idea |
| Leave the match, and rewrite the stored answer so it always shares 80 characters with the message | The answer is what the run stored. The feed does not get to require a shape the cut does not have |
| Hide the message in the renderer by comparing drawn text | The same match, one layer later, where a test can pass by not looking at the steps |

## Analysis

2026-12-02 · watermark 2026-12-02 (the week's merged set; no Linear status) · **Right approach.**

1. **Reuse** — nothing is added. The drop composes `reviewRounds`. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — the decision that rejected the match is [FIX-3019](../FIX-3019/DECISIONS.md). **Folded** as the whole change.
3. **Other shapes** — a wider match, or a match at draw time. Both **dropped** above.
4. **New factors** — none that move this. The rest of the week is in the report.
5. **Necessity** — the match is the failure the decision named. Removing it is the change.
6. **Ergonomics** — no new call.
7. **Concerns** — a last message that is not the stored answer disappears from the steps. That is the decision's rule, not a new loss. **Recorded.**

## How it got here

- **Draft** — the weekly review of 25 Nov–2 Dec 2026. One finding qualified. Linear could not be reached, so this directory is the review's id until an issue is filed.

## Notes from review
