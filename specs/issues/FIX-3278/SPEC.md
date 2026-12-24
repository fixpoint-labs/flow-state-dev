# FIX-3278 · A flow draws its own main content

**Spec** · [Decisions](DECISIONS.md)

The page and the panel tab this issue also names are built (FIX-3345 and `panelTabs`). This covers
its content tabs. Composer chips stay open.

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens a teammate that works on contracts** | Sees a conversation, and has to ask what is there | Sees the contracts, with the conversation beside them or one tab away |
| **wants to talk to it** | Types in the conversation | The same, in the screen or in the Conversation tab. It is one conversation |
| **reloads, or shares the address** | Is in the conversation | Is on the same tab and the same record |
| **is asked something while on the other tab** | (no such thing) | Sees a yellow dot on Conversation |
| **opens any other teammate** | Sees its conversation | The same. There are no tabs |

## The goal, and how we'll know it's met

**A teammate whose work isn't a conversation opens on its work.**

| Is it the right goal? | |
|---|---|
| **The real need** | Every teammate is drawn as a chat, whatever its flow does. A flow that keeps a table, a board or a document has nowhere to show it but a sheet over the chat |
| **Smaller, and rejected** | A plugin's page (FIX-3345). It belongs to no teammate, so picking the teammate still shows a chat |
| **Bigger, and not this issue's** | A teammate with no conversation at all · replacing how the conversation itself is drawn |
| **Not done if** | Another flow's teammate changes · the conversation can't be reached · a plugin needs a change in Teammates to use it |

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-flow-draws-its-main-content/` · model n/a (scripted) · headless Chromium |
| **Signal** | `a:opens` · `a:others` · `a:record` · `a:talk` |
| **Anti-game** | The teammate runs on a worker flow the plugin itself adds, not the built-in one; the address is opened in a new window |
| **Controls that must fail** | `any-flow` must fail `a:others` · `forget-tab` must fail `a:record` |

## What changes

```mermaid
flowchart LR
  W["a teammate is opened"] --> Q{"does a plugin draw<br/>for its flow?"}
  Q -->|"no"| C["its conversation, as today"]
  Q -->|"yes"| T["tabs over the main area"]
  T --> S["the flow's screen"]
  T --> C2["Conversation"]
  S -.->|"may hold"| C2
```

A tab is only there when a plugin has something to show for that teammate.

```ts
[teammates.slots.contentTabs]: {
  contracts: { title: "Contracts", flow: "contracts-desk", first: true, entry: ui("desk") },
},
```

**Docs:** none in this PR. The changeset names the slot and the props. Plugin Builder's `plugin-kit`
and `plugin-ui` skills say when to use it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `panelTabs`, a tab of the right panel, for every teammate or one `worker` | **Follows** its shape: `title`, `order`, `worker` |
| `openTeammate(workerId)` ([FIX-3398](../FIX-3398/SPEC.md)) | **Extends** with which tab, and on what |
| The conversation, whole, with its composer | **Hands** it to the screen as a component, so no plugin writes a second one |

| Adds | Existing piece considered | Why it doesn't fit |
|---|---|---|
| The `contentTabs` slot | `pages` | A page has no teammate, no conversation, and its own tab on the rail |

| The debt | |
|---|---|
| **Adds** | One slot and one optional argument |
| **Leaves** | The right panel stays beside the screen, so a wide one is narrow until the panel is folded |

**Net: up, by one slot.**

## Sign off

1. **[D1](DECISIONS.md#d1) · Tabs beside the conversation, never instead of it.** If wrong: a flow
   that has no use for a conversation still shows the tab.
2. **[D2](DECISIONS.md#d2) · Matched by `flow` or `worker`.** If wrong: a screen shows for teammates
   it wasn't meant for.

Feature · `teammates` · small · part of FIX-3278 · after FIX-3345's page
