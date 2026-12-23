# FIX-3368 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this overnight on 2026-12-23 and said not to wait for his approval, so it was built
beside this spec. It can still be changed: nothing is released.

<a name="d1"></a>
## D1 · The icon is named under `flowState`

| | |
|---|---|
| **Instead of** | A top-level `icon` in `package.json`, as VS Code has, or a file name the app looks for |
| **Because** | Everything FSD reads of a plugin's own is under `flowState`, and a misspelled key there is refused |
| **Locks in** | An app from before this refuses a plugin that names an icon, since it refuses keys it doesn't know. The overnight plugins must work on today's `main`, so they add the line after this merges |

**What would change my mind:** plugins need to be shared with people on older versions. Then the
top-level key is the better place, since older apps ignore it.

## Decided, not asked

- **SVG or PNG, at most 32 KB.** Every icon is sent with each read of the plugin list.
- **Drawn in an `<img>`.** A browser runs no script and loads nothing from an image drawn so.
- **`pack` refuses a bad icon; the app only leaves it out.** A picture is no reason to stop a plugin.
- **A plugin that is off or untrusted shows the plain mark.** The app reads nothing of a plugin its
  gate didn't pass, and an icon isn't worth an exception. Turning one on shows its icon first.
- **Plugins pulled in by another show no icon on its approval.** They are listed there by name.
- **The plain mark is a plug.** Never a bot face: a plugin isn't a teammate.
