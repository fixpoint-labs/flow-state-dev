# FIX-3345 · A plugin's page fills the main area, with a tab on the left rail

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **works through a plugin's records for an hour** | Works in a 720px sheet over the conversation. A reload closes it | Works across the main area, with the list beside it |
| **reloads, presses Back or shares the address** | Starts again from the plugin's first screen | Is on the same record |
| **wants to know if anything is waiting** | Opens the plugin to look | Reads the count on its tab |
| **looks for a plugin** | Finds a letter on the rail, or a row far down the sidebar | Finds an icon on the rail, or types its name in ⌘K |
| **presses a record in a plugin's sidebar** | Nothing can happen. The sidebar can't open anything | The page opens on that record, and the row is marked |
| **opens the address of a removed plugin** | (no such thing) | Is told the page isn't installed. The team is still there |

## The goal, and how we'll know it's met

**A person works in a plugin's own screen for as long as the work takes, and always comes back to
the record they were on.**

| Is it the right goal? | |
|---|---|
| **The real need** | Four of the 16 plugins built their own full window over a sheet. Five of the productivity plugins being built now asked for this, each on its own: a list of records with one open, kept across a reload, with a count on the tab |
| **Smaller, and rejected** | A wider sheet. It still closes on a reload and still covers what it was opened from |
| **Bigger, and not this issue's** | A sidebar that lists sessions, and moving Team onto the same route (both stay in FIX-3345) · a flow that draws its own conversation (FIX-3278) |
| **Not done if** | A second window on the same address shows another record · the count needs a reload · a plugin needs a change in Teammates to use any of it |

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-page-in-teammates/` · model n/a (scripted) · headless Chromium |
| **Signal** | `a:tab` · `a:record` · `a:back` · `a:waiting` · `a:outside` · `a:many` |
| **Anti-game** | The address is opened in a new window; two records are opened before Back; the count is read before and after an approval |
| **Controls that must fail** | `no-recount` must fail `a:outside` · `no-more` must fail `a:many` · `forget-record` must fail `a:record` and `a:back` · `first-count` must fail `a:waiting` |

## What changes

```mermaid
flowchart LR
  T["a tab on the rail"] --> S["the plugin's sidebar: a list"]
  T --> P["the plugin's page, on one record"]
  S -->|"openPage(key, item)"| P
  X["a sheet · a panel tab · a reply button · ⌘K · an address"] -->|"openPage"| P
```

Everything leads to one place, the page, and the page's address says which record.

```ts
contributes: () => ({
  [teammates.slots.pages]: { contracts: { title: "Contracts", entry: ui("page") } },
  [teammates.slots.sidebars]: {
    contracts: { title: "Contracts", icon: "file-text", opens: "contracts", waiting: "contracts/waiting", entry: ui("list") },
  },
}),
```

A plugin with no list leaves the second fill out, and its page has the tab.

**Docs:** none in this PR. The changeset names the slot and the props. Plugin Builder's `plugin-kit`
and `plugin-ui` skills say when to use a page.

## What stays as it is

- Every plugin written today. The slots gain optional fields and the fills gain props.
- Sheets. A page and a sheet get the same props, so one component can be both.
- The right panel belongs to a teammate, so it isn't shown beside a page.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The Settings screen, opened in the conversation's place by `?screen=` | **Builds on.** A page takes the same place |
| `sidebars`, a list panel with a letter on the rail | **Extends** with `icon`, `waiting`, `opens` and props |
| `TeammatesLinks` ([FIX-3398](../FIX-3398/SPEC.md)) | **Extends** with `openPage` |
| [FIX-3398 D1](../FIX-3398/DECISIONS.md#d1), sidebars are told nothing | **Amends**, as it said it would once this was settled: a sidebar gets `openPage` and `openTeammate`, never a sheet |

| Adds | Existing piece considered | Why it doesn't fit |
|---|---|---|
| The `pages` slot | `sheets` | A sheet covers what is open, is 720px wide and isn't in the address |
| `waiting`, a view that counts | A count the plugin's screen sets | A page isn't drawn until it is opened, which is when the count is needed |

| The debt | |
|---|---|
| **Removes** | The reason for each plugin's own full window |
| **Adds** | One slot, one call, four optional fields. Permanent by design |
| **Leaves** | A section's item can still open a sheet (`opens`), which FIX-3345's rule is against. Plugins rely on it today |

**Net: up, and it replaces code each plugin was writing for itself.**

## Sign off

1. **[D1](DECISIONS.md#d1) · A page is its own slot, and a sidebar may name one.** If wrong: two
   slots where one would do.
2. **[D2](DECISIONS.md#d2) · The address holds one short `item`.** If wrong: a plugin that wants
   filters in its address can't have them.
3. **[D3](DECISIONS.md#d3) · Icons are names from a fixed set.** If wrong: a plugin can't show its
   own logo on the rail.

Feature · `teammates` · medium · part of FIX-3345 and FIX-3278
