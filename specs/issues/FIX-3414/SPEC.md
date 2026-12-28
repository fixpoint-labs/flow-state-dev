# FIX-3414 · A plugin's teammates are in one place in the sidebar

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **installs a plugin with five teammates** | Finds them spread between Team and Experts, among their own | Finds them under the plugin's name, below their own team |
| **doesn't need them today** | Scrolls past them | Folds *From plugins* once; it stays folded |
| **is needed by one of them** | Sees *you* on its row | The same, and on the folded section's header |

## The goal, and how we'll know it's met

**Installing a plugin never makes your own team harder to find.**

| Is it the right goal? | |
|---|---|
| **The real need** | The sidebar sorts teammates by whether they hand work on, which says nothing about where they came from. Two plugins add eight rows |
| **Smaller, and rejected** | A plugin that hides its teammates. The user could no longer see or reach what is running for them |
| **Bigger, and not this issue's** | Sorting the sidebar by hand · folding one plugin at a time |
| **Not done if** | A teammate shows twice or nowhere · the user's own teammate lands under a plugin · a folded one that needs you says nothing |

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/plugin-teammates-in-one-place/` · model n/a · headless Chromium |
| **Signal** | `a:grouped` · `a:folded` |
| **Anti-game** | The plugin has one of each kind of teammate, and the user's own comes from the same scope |
| **Control that must fail** | `mixed` must fail both |

## What changes

```mermaid
flowchart LR
  W["a teammate"] --> P{"did a plugin<br/>add it?"}
  P -->|"yes"| F["From plugins,<br/>under the plugin's name"]
  P -->|"no"| D{"hands work on?"}
  D -->|"yes"| T["Team"]
  D -->|"no"| E["Experts"]
```

**Docs:** the changeset. Nothing for a plugin's author to do.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The loader knows which plugin each worker's file came from | **Uses** it; it was read and dropped |
| Experts: a section that folds, stays folded and says when someone in it needs you | **Follows** it, as a third built-in section |
| The Teammates view that lists who hands work on | **Extends** it, with the plugin each teammate came with |

**Net: up, by one section and one field.**

## Sign off

1. **[D1](DECISIONS.md#d1) · One section for all plugins, with a heading each.** If wrong: someone who
   uses one plugin's teammates all day can't fold only the others.

Feature · `teammates` · small · after FIX-3345's rail
