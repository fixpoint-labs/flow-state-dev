# FIX-3414 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this overnight on 2026-12-23 and said not to wait for his approval, so it was built
beside this spec. It can still be changed: nothing is released.

<a name="d1"></a>
## D1 · One section for every plugin's teammates

| | |
|---|---|
| **Instead of** | A section of its own for each plugin |
| **Because** | Most plugins add one teammate or none. A dozen sections with one row each are as long as the list they tidy. One fold puts them all away. A teammate you use daily can be pinned to the rail |
| **Locks in** | The section's key, `plugins`, by which an app withholds it |

**What would change my mind:** people pin or scroll to the same plugin's teammates every day.

## Decided, not asked

- **By where it came from, not by a setting.** A plugin can't choose to sit in Team.
- **Your copy of a plugin's teammate stays under the plugin.** Changing its settings doesn't move it.
- **A teammate of the same name in your own folder is yours**, since that is the one that runs.
- **The heading is the plugin's name, in words**: `field-crew` is Field Crew.
- **Alt+↑ and Alt+↓ now follow what the sidebar shows**, Experts included. They followed the roster's
  own order before.
