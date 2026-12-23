---
"@flow-state-dev/harness-manager": minor
---

The harness kit's `workspace` is optional (FIX-3258).

- **`harnesses({})` with no `workspace` means coding is off.** The kit serves the coding board alone (the `harnesses` flow's `codingBoard` view, which task cards read), and nothing else: no `coder` worker flow, no readiness context on workers, no `readiness` or `models` view, no *Code with* session field, and no readiness check, even with `logReadiness`. An empty `harnesses` slot is fine then; whatever a plugin fills it with is not checked or offered.
- With a `workspace`, nothing changes.

Docs: the harness-manager README's kit section gains the no-`workspace` case.
