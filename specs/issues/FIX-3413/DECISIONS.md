# FIX-3413 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this overnight on 2026-12-23 and said not to wait for his approval, so it was built
beside this spec. It can still be changed: nothing is released.

<a name="d1"></a>
## D1 · The app kit lets an app hand its card renderers props

| | |
|---|---|
| **Instead of** | Teammates picking the plugins' renderers out of the registry and wrapping each |
| **Because** | The app kit already wraps each one, to catch its errors, and knows which are fills. Teammates would have to tell them from its own by comparing. Any app built on the kit has the same need |
| **Locks in** | `RendererPropsProvider`. The item's own props win over a same name |

**What would change my mind:** a card that needs something of its own place, such as which
conversation it is in. That is a prop per line, not per page.

## Decided, not asked

- **Teammates' own lines get nothing.** They already open things their own way.
- **The same card works in a task's conversation**, since the links there are the page's.
