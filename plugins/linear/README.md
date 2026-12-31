# Linear

Ask for anything about your Linear issues, and approve its changes. Linear Assistant works with the issue tools of Linear's own MCP server, and Chief of Staff can hand it work.

![The Linear page: a comment waiting for approval, shown as it will be posted, above the changes made so far](screenshot.png)

![A card in the conversation: the issues assigned to someone, grouped by priority, each on one line with its status at the end](screenshot-cards.png)

## Set it up

1. In Linear, open **Settings**, then **Security & access**, and make a personal API key. You can limit it to some teams, or to reading.
2. Pack the plugin, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/linear --out /tmp`
3. In Workstation, open **Plugins**, add `/tmp/linear-1.4.0.fsd-plugin` and approve it. An older Workstation, which can't let a plugin name its keys, refuses the file.
4. Open **Plugins**, then **Linear**, add the key, and restart.
5. Open **Linear** on the left bar. It says whose account it is connected to. Press **What's assigned to me?**

## What it can do

It finds and reads issues, comments and people without asking. It creates an issue, changes one or posts a comment only after you approve it, unless you turned that off. It has no tool that deletes, and it changes nothing but issues and their comments. Linear's search also covers projects and documents, so it can read those.

## What it shows

Answers come as cards in the conversation, filled in from Linear and not by the model:

- **A list of issues**, in groups by status, priority, person, project, cycle, label or due date, in groups Linear Assistant makes itself, or as a board. You can regroup it on the card. It holds up to 300 issues and says when Linear has more.
- **One issue**: its facts, description, sub-issues, relations, pull requests and latest activity. A line in any list opens to the same.
- **A project, a cycle or a milestone**: how much is done, by status and by person, and the issues worth a look: overdue, urgent but not started, or started and untouched for two weeks.
- **What happened** on one issue or several, and **a line for each change** you approved.

A card shows Linear as it was at the time at its foot. The round arrow reads it again. Cards only read.

## Approving a change

It asks before each change. To let some through, open **Linear** on the left bar and untick them under **Ask me before**: creating an issue, changing one, or commenting. It applies at once, to you and to every teammate with these tools. Changes made without asking are listed on the page and marked. With asking off, text planted in an issue could lead to a change you didn't ask for.

![The Linear page, where only changing an issue is let through without asking](screenshot-asking.png)

Before a change, you see the issue, what changes from what to what, or the whole comment. Answer in the conversation, or on the Linear page. When the work came as a task, answer on the Linear page: a task's card has no buttons for it.

The page lists every change, who asked for it, and whether Linear confirmed it. A change that gets no answer isn't sent again. It is marked, so you can look at the issue.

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
