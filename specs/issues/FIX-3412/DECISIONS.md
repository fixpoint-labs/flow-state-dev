# FIX-3412 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this overnight on 2026-12-23 and said not to wait for his approval, so it was built
beside this spec. It can still be changed: nothing is released.

<a name="d1"></a>
## D1 · Supply Workforce's browser entry whole, not a smaller client for plugins

| | |
|---|---|
| **Instead of** | A `teammates` client of its own with a few reads and one send |
| **Because** | Plugins already depend on these names, copied. A second client would be a second set to keep, and would miss what the next plugin needs. The entry is already kept safe for a browser, by a test |
| **Locks in** | A name removed from that entry breaks installed plugins, where today it breaks only apps in this repository |

**What would change my mind:** a break in that entry that reaches people's installed plugins. Then
plugins get a smaller entry with a promise.

## Decided, not asked

- **No new power.** A plugin's screen already runs in the page as the user and reaches the same
  routes. This gives the calls names.
- **`useClient` is public.** Without it each plugin makes a second client, and so a second live
  connection.
- **Workforce's React components aren't supplied.** No plugin has asked for one.
- **A plugin that must also run on an older Teammates keeps its own names for now.** The import fails
  when the screen loads, and there is no way to ask first.
