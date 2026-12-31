# Linear

Ask for anything about your Linear issues, and approve every change. Linear Assistant works with the issue tools of Linear's own MCP server.

## Set it up

1. In Linear, open **Settings**, then **Security & access**, and make a personal API key. You can limit it to some teams, or to reading.
2. Pack the plugin, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/linear --out /tmp`
3. In Workstation, open **Plugins**, add `/tmp/linear-1.1.1.fsd-plugin` and approve it. An older Workstation, which can't let a plugin name its keys, refuses the file.
4. Open **Plugins**, then **Linear**, add the key, and restart.
5. Start a conversation with **Linear Assistant**.

## What it can do

It finds and reads issues, comments and people without asking. It creates an issue, changes one or posts a comment only after you approve what will be sent, in the conversation. It has no tool that deletes, and it changes nothing but issues and their comments. Linear's search also covers projects and documents, so it can read those.

In a task it can only read, because a task's card can't answer an approval. Ask for changes in a conversation with it.

To give another teammate the same tools, add this to its file. The approvals stay.

```yaml
mixins:
  linear: [tools]
```

## Your key

It is kept in the folder's `.flow-state/.env` file and sent only to `https://mcp.linear.app`. Changes are made in Linear as the key's owner, whoever is using Workstation.

## What other people write in Linear

An issue can hold text meant to misdirect a teammate. Linear Assistant is told to treat it as information, and it can't change Linear without you. It can still message your other teammates, as every teammate can. The issues it reads go to the models your team uses.

## Remove it

In **Plugins**, open **Linear**, remove the key, then press **Remove**. You can also revoke the key in Linear.
