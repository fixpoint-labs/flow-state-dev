# FIX-3368 · Plugins have an icon

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **has a dozen plugins installed** | Reads a list of names | Spots the one they want by its picture |
| **is asked to approve a plugin** | Sees a name, a hash and files | Sees the same picture they will see once it's in |
| **writes a plugin** | Can't give it a look of its own | Names an image file in `package.json` |

## The goal, and how we'll know it's met

**Each plugin reads as its own product wherever Teammates lists it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Telling plugins apart, before and after installing one |
| **Smaller, and rejected** | A name from a fixed set, as rail tabs have. It tells tabs apart; it doesn't give a plugin a look of its own |
| **Bigger, and not this issue's** | A plugin directory · an icon per screen · the icon in the sidebar |
| **Not done if** | An icon runs code or loads anything · a plugin without one looks like a teammate |

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-shows-its-icon/` · model n/a · headless Chromium |
| **Signal** | `a:approval` · `a:list` · `b:neutral` · `b:inert` |
| **Anti-game** | Colors are read off the drawn pixels, not the element. The hostile icon is also put inline, where it must reach the network |
| **Control that must fail** | `not-sent` must fail `a:approval`, `a:list` and `b:inert` |

## What changes

```mermaid
flowchart LR
  F["icon.svg, named<br/>in package.json"] --> K{"pack: can it<br/>be shown?"}
  K -->|"no"| R["refused,<br/>naming the file"]
  K -->|"yes"| A["shown on the approval"]
  A --> L["shown in the<br/>plugin list"]
```

**Docs:** the changeset · Plugin Builder's manifest skill.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `flowState`, where a plugin's own fields go | **Extends** it with one key |
| The gate that decides which installed plugins are read | **Uses** it: an icon is read only behind it |
| The one screen part that lists and approves plugins | **Extends** it |

**Net: up, by one field and one file.**

## Sign off

1. **[D1](DECISIONS.md#d1) · A plugin with an icon needs an app with this change.** If wrong: plugin
   authors leave icons out until everyone has updated.

Feature · `app`, `teammates` · small · depends on nothing unmerged
