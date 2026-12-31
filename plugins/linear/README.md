# Linear

Ask for anything about your Linear issues, and approve every change. Linear Assistant works with the issue tools of Linear's own MCP server, and Chief of Staff can hand it work.

![The Linear page: a comment waiting for approval, shown as it will be posted, above the changes made so far](screenshot.png)

## Set it up

1. In Linear, open **Settings**, then **Security & access**, and make a personal API key. You can limit it to some teams, or to reading.
2. Pack the plugin, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/linear --out /tmp`
3. In Workstation, open **Plugins**, add `/tmp/linear-1.2.0.fsd-plugin` and approve it. An older Workstation, which can't let a plugin name its keys, refuses the file.
4. Open **Plugins**, then **Linear**, add the key, and restart.
5. Open **Linear** on the left bar. It says whose account it is connected to. Press **What's assigned to me?**

## What it can do

It finds and reads issues, comments and people without asking. It creates an issue, changes one or posts a comment only after you approve it. It has no tool that deletes, and it changes nothing but issues and their comments. Linear's search also covers projects and documents, so it can read those.

Before a change, you see the issue, what changes from what to what, or the whole comment. Answer in the conversation, or on the Linear page. When the work came as a task, answer on the Linear page: a task's card has no buttons for it.

The page lists every change you approved, who asked for it, and whether Linear confirmed it. A change that gets no answer isn't sent again. It is marked, so you can look at the issue.

To give another teammate the same tools, add this to its file. The approvals stay.

```yaml
mixins:
  linear: [tools]
```

## Your key

It is kept in the folder's `.flow-state/.env` file and sent only to `https://mcp.linear.app`. Changes are made in Linear as the key's owner, whoever is using Workstation.

## What other people write in Linear

An issue can hold text meant to misdirect a teammate. Before Linear Assistant reads what Linear answers, a small model checks it, and a warning goes ahead of anything suspicious. When no model can check it, that is said instead. Linear Assistant is told to treat all of it as information, and it can't change Linear without you.

That lowers the risk and doesn't remove it: it can still message your other teammates, as every teammate can. The issues it reads go to the models your team uses.

## Remove it

In **Plugins**, open **Linear**, remove the key, then press **Remove**. You can also revoke the key in Linear.
