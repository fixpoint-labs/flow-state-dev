# FIX-3278 · Decisions

[Spec](SPEC.md) · **Decisions**

Jake asked for this overnight on 2026-12-23 and said not to wait for his approval, so it was built
beside this spec. Both choices can still be changed: nothing is released.

| | Chosen | Instead of | It comes down to |
|---|---|---|---|
| **D1** | Tabs, with Conversation always one | The screen takes the conversation's place | Whether you can always reach what asks you |
| **D2** | `flow` or `worker` on the fill | The flow names its own component | Who decides what is drawn |

<a name="d1"></a>
## D1 · Tabs beside the conversation, never instead of it

| | |
|---|---|
| **Instead of** | A renderer that replaces the conversation outright |
| **Because** | Approvals, questions and errors arrive in the conversation. A screen that forgot to draw them would leave a run stuck with nothing on screen to say so. With `first: true` the flow's screen is still what the teammate opens on |
| **Locks in** | `teammates.slots.contentTabs`; the key `conversation` is Teammates' own; a dot on Conversation while it waits on you |

**What would change my mind:** a flow that truly has no conversation, which would need to say so itself.

<a name="d2"></a>
## D2 · A fill says which teammates it is for

| | |
|---|---|
| **Instead of** | A flow's definition naming its component |
| **Because** | A flow runs on the server and knows no app. The fill is where every other screen is declared. `flow` covers everyone on that flow, one the user hires later included; `worker` covers one teammate on the built-in flow, which is what most plugins have |
| **Locks in** | A fill with neither is for every teammate, as a panel tab is. `first` then does nothing: no plugin puts its screen before everyone's conversation |

**What would change my mind:** plugins need to match on something else a teammate has, such as its team.

## Decided, not asked

- **The screen can hold the conversation.** It is handed `Conversation`, the whole thing with its
  composer, already followed. It is the same one the tab shows, so nothing is said twice.
- **What was open stays.** Going to Conversation and back returns to the same record. Picking the
  open tab again goes to where the screen starts.
- **Words handed to a composer bring the conversation forward**: a task's follow-up, a new routine.
- **A removed plugin's tab falls back to the conversation**, and the address is put right.
