---
title: Teammates plugin slots
sidebar_label: Plugin slots
type: reference
description: "Every slot a plugin can fill in Teammates: the key, the value's fields and the props each component is drawn with."
---

# Teammates plugin slots

A plugin is a folder that fills an app's slots, with files or a kit of its own. A slot is an opening the app leaves for that. The `teammates` kit, from `@flow-state-dev/teammates/kit`, opens the slots below, which put your React components on the [Teammates](./teammates.md) screen. [Plugins](../../build/plugins.md) covers writing, packing and installing one.

## Fill a slot

React components go in through the plugin's kit. It names the kit and the slots it fills in `requires`, then contributes entries by key. This one adds a panel tab and the sheet its cards open:

```ts title="kit/index.ts"
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createOrdersFlow } from "./flow";

const TEAMMATES = {
  kitName: "teammates",
  slots: { panelTabs: "teammates.panelTabs", sheets: "teammates.sheets" },
} as const;

const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "orders",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.panelTabs]: { orders: { title: "Orders", entry: ui("orders-tab.tsx") } },
    [TEAMMATES.slots.sheets]: { "orders/order": { title: "Order", entry: ui("order-sheet.tsx") } },
  }),
  install: () => ({ flows: [createOrdersFlow()] }),
});
```

`createOrdersFlow` makes the plugin's own flow, which serves an `open` view of orders. Each `entry` is a module whose default export is the component:

```tsx title="ui/orders-tab.tsx"
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";
import type { TeammatesPanelTabProps } from "@flow-state-dev/teammates/kit";

const openOrders = viewRef("orders", "open");

export default function OrdersTab({ SheetItem }: TeammatesPanelTabProps) {
  const { value } = useView(openOrders, {});
  const orders = (value ?? []) as { id: string }[];
  return (
    <ul>
      {orders.map((order) => (
        <li key={order.id}>
          <SheetItem sheet="orders/order" item={order.id}>{order.id}</SheetItem>
        </li>
      ))}
    </ul>
  );
}
```

`orders-tab.tsx` and `order-sheet.tsx` draw after the restart that adds the plugin, with no page build.

## Slots

Every entry takes `entry`, the module's path. A plugin builds an absolute one, as `ui` does above. A field a slot doesn't list stops the app from starting. So do two kits filling one key, even when their plugins are installed in different scopes (the user's and the folder's).

| Slot | What it adds | Key | Other fields | Props |
| --- | --- | --- | --- | --- |
| [`pages`](#pages-and-sidebars) | A screen in the main area | page id | `title`, `order?`, `icon?`, `waiting?`, `rail?` | `TeammatesPageProps` |
| [`sidebars`](#pages-and-sidebars) | A whole sidebar | sidebar id | `title`, `order?`, `icon?`, `waiting?`, `opens?` | `TeammatesSidebarProps` |
| [`sections`](#sidebar-sections-and-items) | A section of the default sidebar | section id | `title`, `order?` | `TeammatesSidebarProps` |
| [`sectionItems`](#sidebar-sections-and-items) | A row in a section | `<section>/<item>` | `title?`, `page?`, `opens?` | none |
| [`sheets`](#sheets) | A sheet over the conversation | sheet id | `title?` | `TeammatesSheetProps` |
| [`contentTabs`](#content-tabs) | A tab beside a teammate's conversation | tab id | `title`, `order?`, `flow?`, `worker?`, `first?` | `TeammatesContentTabProps` |

| Slot | What it adds | Key | Other fields | Props |
| --- | --- | --- | --- | --- |
| [`panelTabs`](#panel-tabs) | A tab of the right panel | tab id | `title`, `order?`, `worker?` | `TeammatesPanelTabProps` |
| [`replyButtons`](#reply-buttons) | A button under each reply | button id | `title?` | `TeammatesReplyButtonProps` |
| [`workerSettings`](#worker-settings) | A part of the hire and edit forms | setting id | `title?`, `order?` | `TeammatesWorkerSettingsProps` |

Where a slot takes `order`, the lowest goes first. Entries without one come last, in the order their plugins were installed. [Cards in a conversation](#cards-in-a-conversation) use a separate kit's slot.

## Props that open things

`TeammatesLinks` is part of the props of pages, content tabs, panel tabs, reply buttons, sheets and cards. None of the calls returns anything.

| Call | Opens |
| --- | --- |
| `openPage(key, item?)` | A page of `pages`. Closes any open sheet |
| `openTeammate(workerId, at?)` | A teammate's conversation, or with `at: { tab, item? }` one of their content tabs (`"conversation"` for the conversation). An id not on the teammates list opens nothing |
| `openTask({ sessionId, taskId })` | A task: the conversation that filed it, and its id there. A deleted task says so |
| `openSheet(key, item?)` | A sheet of `sheets`. From a sheet, it takes that sheet's place |

Sidebars and sections get `openPage` and `openTeammate` only.

## Pages and sidebars

Each has a tab on the left rail, after the team's. Pages and sidebars share one `order`.

| Field | Slot | Meaning |
| --- | --- | --- |
| `icon` | both | One of Teammates' own icon names, such as `inbox`, `kanban`, `table` or `wallet`. Without one, the tab shows the title's first letter |
| `waiting` | both | A view of yours, as `"<flow>/<view>"`, that takes no input and returns a number. The tab counts it as waiting on the user |
| `rail` | `pages` | `false` gives the page no tab |
| `opens` | `sidebars` | A page key. Picking the sidebar's tab opens that page too, and the two share the tab |

| Props | Fields |
| --- | --- |
| `TeammatesPageProps` | `TeammatesLinks`, `item?` |
| `TeammatesSidebarProps` | `openPage`, `openTeammate`, `page?: { key, item? }`, the page open in the main area |

A page's address names its key and `item`, so a reload, a link and Back return to the same record. A page is unmounted when something else opens, so keep a draft in a record. The sidebar key `team` belongs to Teammates and isn't drawn.

## Sidebar sections and items

Teammates draws each section's header and fold, and remembers in the browser whether it is open. Your component is the body. The built-in sections are entries of the same slot:

| Key | Title | `order` |
| --- | --- | --- |
| `workers` | Team | 10 |
| `contributors` | Experts | 20 |
| `plugins` | From plugins (the teammates your plugins add, under each plugin's name) | 30 |

A `sectionItems` entry with `page` opens that page when clicked, and one with `opens` opens that sheet. An item whose section isn't drawn isn't drawn either, and the browser console says so.

## Sheets

A sheet opens over the conversation, as a task does. It takes keyboard focus and gives it back when it closes. Its `title` defaults to its key.

`TeammatesSheetProps` is `TeammatesLinks` and `item?`, the item it was opened on.

## Content tabs

A content tab is a screen of yours beside a teammate's conversation.

| Field | Meaning |
| --- | --- |
| `flow` | Only teammates whose worker runs on this flow |
| `worker` | Only this worker. With `flow` too, both must match. With neither, every teammate |
| `first` | The teammate opens on this tab. Ignored without `flow` or `worker` |

| `TeammatesContentTabProps` | Meaning |
| --- | --- |
| `workerId`, `sessionId` | The teammate and their conversation |
| `item?` | What the tab was opened on |
| `Conversation` | The whole conversation with its composer. Render it once, in a sized box at least 360px wide |
| `TeammatesLinks` | [The calls above](#props-that-open-things) |

The address keeps the tab and `item`. The key `conversation` belongs to Teammates and isn't drawn.

## Panel tabs

Your tabs follow *Tasks*, *Pull requests* and *Routines* on the right panel's rail, with the title's first letter as the icon and no count. `worker` limits a tab to one teammate's panel. The open tab is remembered per teammate. The keys `tasks`, `pull-requests` and `routines` aren't drawn.

| `TeammatesPanelTabProps` | Meaning |
| --- | --- |
| `workerId`, `sessionId` | The teammate and their conversation |
| `SheetItem` | A card like a task's. Props: `sheet`, `item`, `label?` (accessible name), `children`. It opens the sheet beside the panel on that item, marked as open, and a second click closes it |
| `TeammatesLinks` | Here, `openSheet` on the sheet and item already open closes it |

## Reply buttons

Your component is drawn under each finished reply, beside Copy. Read your records once with `useView` and find this reply's own. Return nothing for a reply it isn't for.

| `TeammatesReplyButtonProps` | Meaning |
| --- | --- |
| `workerId`, `sessionId` | The teammate and the conversation |
| `replyId` | Stable across reloads and restarts |
| `text` | The reply's Markdown |
| `ReplyButton` | A button that looks like Copy. Props: `onClick`, `disabled?`, `children` |
| `TeammatesLinks` | [The calls above](#props-that-open-things) |

A button that doesn't load or that throws draws nothing, and the console reports it once.

## Worker settings

Your component is added to *Hire a teammate* and *Edit teammate*. The form's own Save or Hire writes what it stages.

| `TeammatesWorkerSettingsProps` | Meaning |
| --- | --- |
| `mode` | `"hire"` or `"edit"` |
| `workerId?` | The teammate being edited |
| `settings` | The teammate's shown settings, with staged values over them |
| `setSetting(key, value)` | Stages a value. `undefined` takes a staged value back |

The **Can hand coding to** ticks are an entry keyed `coder`, filled by the `coder` kit.

## Cards in a conversation

A card draws a data item your tool wrote with `ctx.emit.data("<plugin>:<card>", value)`. The slot belongs to the `item-renderers` kit, which Teammates installs:

```ts title="kit/index.ts"
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;
```

Add `CARDS` to `requires` and fill `CARDS.slots.renderers` with `{ entry }`, keyed `data:<plugin>:<card>`.

| Behavior | Detail |
| --- | --- |
| Props (`TeammatesCardProps`) | `item: { id, dataType, value }` and `TeammatesLinks` |
| Where it draws | Where the turn wrote the item: in the conversation and in a message's popup |
| Teammates' own lines | An entry for something Teammates already draws, such as a message, an approval or a task card, has no effect |
| While loading, or if it fails to load | No line. A failure is logged |

## What a component can import

A plugin's UI can import these from the page: `react`, `react/jsx-runtime`, `react-dom`, `zod`, `@flow-state-dev/react`, `@flow-state-dev/client`, `@flow-state-dev/workforce/browser`, `@flow-state-dev/teammates/sidebar` and `@flow-state-dev/teammates/coder`. Importing another `@flow-state-dev` package throws unless the page adds it.

`@flow-state-dev/workforce/browser` has `rosterView`, `inboxViewRef` and `createWorkforceClient`, to read the team, its tasks and its conversations and to message a teammate.
