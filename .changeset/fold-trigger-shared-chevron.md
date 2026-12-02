---
"@flow-state-dev/shift-manager": patch
---

The `workforce-lines` registry component exports `FoldTrigger`, the chevron trigger its *Task brief* and sender folds use (FIX-3039).

- **`FoldTrigger`**: a collapsible's trigger that draws its children and then a chevron pointing right while closed and down while open. An app's own folding card can use it to match the conversation's folds. It takes `CollapsibleTrigger`'s props.

Docs: none
