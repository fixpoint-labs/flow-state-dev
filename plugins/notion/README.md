# Notion

Ask about anything in your Notion, and approve what is written there. Notion Assistant works with the tools of Notion's own MCP server, and Chief of Staff can hand it work.

![Notion Assistant's panel with two pinned pages, and one of them open in the sheet beside it](screenshot.png)

## Set it up

1. Pack the plugin, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/notion --out /tmp`
2. In Workstation, open **Plugins**, add `/tmp/notion-1.0.0.fsd-plugin` and approve it. An older Workstation, whose connectors can't sign in, can't run it.
3. Open **Plugins**, then **Notion**, and press **Sign in to Notion**. Notion's own page opens, where you pick the workspace. There is no key to make, and it works on every Notion plan. If you open Workstation from another machine, set its own web address first, as `WORKSTATION_ADDRESS`: Notion sends you back only there or to the machine you are on.
4. Open **Notion Assistant**, on the left under From plugins, and ask it to find a page.

## What it can do

It searches pages and databases, reads them with their comments, and queries a database's rows without asking. It creates pages, changes them or comments on them only after you approve it, with the page's title and address in front of you, unless you turned that off. It has no tool that deletes, moves or shares, and it refuses a change that would delete the pages inside a page.

It works in Notion as you: it sees what you can see there, and what it writes carries your name. On a free or Plus plan Notion limits some of its tools, such as sorting a search by date.

## Notion Assistant's panel

- **Recent pages**: what you viewed lately in Notion, or your favorites, your private pages, or what was shared with you.
- **Pinned pages**: the ones you starred here. Pins are yours and stay in Workstation: Notion doesn't see them.
- **Changes in Notion**: every change teammates made there, who made it, and whether Notion confirmed it. A change that gets no answer isn't sent again. It is marked, so you can look at the page.

Press a page to read it in the sheet beside the panel. A database shows its first 30 rows.

A tab opened again shows what it read last, at once. Once that is over a minute old it is read again in the background while you look, and right away after a teammate changes something in Notion. The foot says when it was read, and its button reads it now.

## Approving a change

You see the page, and all that is sent: each property from what to what, the text that is replaced and what replaces it, or the whole new page or comment. For a template you see the text it adds. A new page goes in a page or a database, or is a private draft: it is never put at the top of a teamspace. Answer in the conversation, or on the task's card when the work came as a task.

To let some changes through, open **Plugins**, then **Notion**, and set a tool to **Use without asking**. It applies from the next call, to every teammate with these tools. Changes made without asking are marked under **Changes in Notion**. With asking off, text planted in a page could lead to a change you didn't ask for.

To give another teammate the same tools, add this to its file. What you set about approvals holds for them too.

```yaml
mixins:
  notion: [tools]
```

## What other people write in Notion

A page can hold text meant to misdirect a teammate. Before Notion Assistant reads what Notion answers, a small model checks it, and a warning goes ahead of anything suspicious. When no model can check it, that is said instead. Notion Assistant is told to treat all of it as information, and it can't change Notion without you, except where you turned asking off.

That lowers the risk and doesn't remove it: it can still message your other teammates, as every teammate can. The pages it reads go to the models your team uses.

## Remove it

In **Plugins**, open **Notion**, press **Sign out**, then **Remove**. To end its access in Notion too, disconnect it in Notion's settings, under **Connections**.

The icon is Notion's own, unchanged, from notion.com. Notion and its logo belong to Notion, which didn't make or endorse this plugin.
