# Linear

Ask for anything about your Linear issues, and approve its changes. Linear Assistant works with the issue tools of Linear's own MCP server, and Chief of Staff can hand it work.

![Linear Assistant: an issue as a card in the conversation, and beside it the panel with three pinned issues](screenshot.png)

![A card in the conversation: the issues assigned to someone, grouped by priority, each on one line with its status at the end](screenshot-cards.png)

## Set it up

1. In Linear, open **Settings**, then **Security & access**, and make a personal API key. You can limit it to some teams, or to reading.
2. Pack the plugin, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/linear --out /tmp`
3. In Workstation, open **Plugins**, add `/tmp/linear-1.0.0.fsd-plugin` and approve it. An older Workstation, which has no connectors, refuses the file.
4. Open **Plugins**, then **Linear**, add the key, and restart.
5. Open **Linear Assistant**, on the left under From plugins. Its panel on the right lists your issues. Ask it what's assigned to you.

## What it can do

It finds and reads issues, comments and people without asking. It creates an issue, changes one or posts a comment only after you approve it, unless you turned that off. It has no tool that deletes, and it changes nothing but issues and their comments. Linear's search also covers projects and documents, so it can read those.

## Linear Assistant's panel

Three tabs sit beside the conversation:

- **Recent issues**: the 30 that changed last, yours or everyone's.
- **Pinned issues**: the ones you starred, as they are in Linear now. The star is on each line of the panel, and on an issue opened in a conversation. Pins are yours and stay in Workstation: Linear doesn't see them.
- **Changes in Linear**: every change teammates made there, who made it, and whether Linear confirmed it. A change that gets no answer isn't sent again. It is marked, so you can look at the issue.

Press an issue in the first two to open it in full in the sheet beside the panel.

A tab opened again shows what it read last, at once. Once that is over a minute old it is read again in the background while you look, and right away after a teammate changes something in Linear. The foot of each tab says when it was read, and its button reads it now.

## What it shows in a conversation

Answers come as cards in the conversation, filled in from Linear and not by the model:

- **A list of issues**, in groups by status, priority, person, project, cycle, label or due date, in groups Linear Assistant makes itself, or as a board. You can regroup it on the card. It holds up to 300 issues and says when Linear has more.
- **One issue**: its facts, description, sub-issues, relations, pull requests and latest activity. A line in any list opens to the same.
- **A project, a cycle or a milestone**: how much is done, by status and by person, and the issues worth a look: overdue, urgent but not started, or started and untouched for two weeks.
- **What happened** on one issue or several, and **a line for each change** you approved.

A card shows Linear as it was at the time at its foot. The round arrow reads it again. Cards only read.

## Approving a change

It asks before each change. You see the issue, what changes from what to what, or the whole comment. Answer in the conversation, or on the task's card when the work came as a task.

To let some changes through, open **Plugins**, then **Linear**, and set a tool to **Use without asking**. It applies from the next call, to every teammate with these tools. Changes made without asking are marked under **Changes in Linear**. With asking off, text planted in an issue could lead to a change you didn't ask for.

To give another teammate the same tools, add this to its file. What you set about approvals holds for them too.

```yaml
mixins:
  linear: [tools]
```

## Your key

It is kept in the folder's `.flow-state/.env` file and sent only to `https://mcp.linear.app`. Changes are made in Linear as the key's owner, whoever is using Workstation.

## What other people write in Linear

An issue can hold text meant to misdirect a teammate. Before Linear Assistant reads what Linear answers, a small model checks it, and a warning goes ahead of anything suspicious. When no model can check it, that is said instead. Linear Assistant is told to treat all of it as information, and it can't change Linear without you, except where you turned asking off.

That lowers the risk and doesn't remove it: it can still message your other teammates, as every teammate can. The issues it reads go to the models your team uses.

## Remove it

In **Plugins**, open **Linear**, remove the key, then press **Remove**. You can also revoke the key in Linear.

The icon is Linear's own, unchanged, from [its brand page](https://linear.app/brand). Linear and its logo belong to Linear, which didn't make or endorse this plugin.
