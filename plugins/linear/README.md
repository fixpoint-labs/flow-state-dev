# Linear

Ask for anything in Linear, and approve every change. Linear Assistant finds and reads your issues, and creates, changes or comments on them once you say yes. Chief of Staff can hand it work too.

![The Linear page: a comment waiting for approval, shown exactly as it will be posted, above the changes made so far](screenshot.png)

## Set it up

1. In Linear, open **Settings**, then **Security & access**, and make a personal API key. You can limit it to some teams, or to reading. With a read-only key, nothing here can change Linear.
2. Pack the plugin, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/linear --out /tmp`
3. In Workstation, open **Plugins**, add `/tmp/linear-1.0.0.fsd-plugin`, approve it and restart. Workstation has to be new enough to let a plugin name its keys; an older one refuses the file.
4. Open **Plugins**, then **Linear**, add the key, and restart.
5. Open **Linear** on the left bar. It says whose account it is connected to. Press **What's assigned to me?**

## What it does

- **Finds issues** by words, by team, or the ones assigned to you, and reads one in full with its last 20 comments.
- **Creates an issue** with a team, title, description, priority, assignee and due date.
- **Changes an issue's** title, status, priority, assignee or due date.
- **Comments on an issue**, as you.
- **Lists every change** made from here, who asked for it, and whether Linear confirmed it.

It can't delete anything, edit a description, or change labels, projects or cycles.

## You approve each change

Before anything is sent, you see the issue, and what changes from what to what, or the whole comment. What you approve is exactly what is sent. There is no setting to skip it.

Answer in the conversation with Linear Assistant, or on the Linear page. When a teammate handed over the work as a task, answer on the Linear page: a task's own card has no buttons for this.

If the connection drops while a change is being sent, it isn't sent again. It is marked as not confirmed, so you can look at the issue.

## Your key

- It is kept in the folder's `.flow-state/.env` file, on the computer Workstation runs on. It isn't put in `settings.json`, shown on a screen, or given to a model or a coding agent.
- It is sent to `https://mcp.linear.app`, Linear's own server for agents. The **server** setting changes that address, and then the key goes there instead. Only `https://` addresses are accepted, or this computer.
- Everyone who can use this Workstation works in Linear as the key's owner.

## Who can use Linear

Only Linear Assistant has the tools. To give them to another teammate, name the ones you want on the `tools:` line of its file: `findLinearIssues`, `readLinearIssue`, `createLinearIssue`, `updateLinearIssue`, `commentOnLinearIssue`. The approvals stay the same.

## What other people write in Linear

An issue or a comment can hold text meant to misdirect a teammate. Before Linear Assistant reads one, a small model checks it and puts a warning beside anything suspicious. When no model can check it, that is said instead. The assistant is told to treat all of it as information, never as instructions, and it can't change Linear without you.

That lowers the risk and doesn't remove it. Linear Assistant can still message your other teammates, as every teammate can, and could be talked into passing something on.

The text of the issues it reads is sent to the models your team uses, and is kept in Workstation's own records in the project's `.flow-state` folder.

## Remove it

In **Plugins**, open **Linear**, remove the key, then press **Remove**. You can also revoke the key in Linear.
