# Threads

Take one topic from a teammate's reply into a conversation of its own, and find it again later. Your main conversation stays as it is.

![A thread about one reply, with the Threads tab beside it](./screenshot.png)

## What it adds

- **Start thread**, under every reply of a teammate, beside *Copy*. It opens a sheet with that reply at the top and a message box. The same teammate answers. Once a reply has a thread, the button reads **Open thread**.
- **The Threads tab** in the right panel: this teammate's threads, newest first. A thread that is answering says so, and one that waits on you says *Needs you*. **Close thread** folds a thread under *Closed*. A new message opens it again. While a thread is answering or waiting on you, it stays open.

The thread is Workstation's own chat, so you can attach files, approve things and answer questions in it. If you ask for work there, the teammate passes the line you typed to your main conversation, word for word, so the task shows on the board you already watch. A file you attached stays in the thread.

## Try it in two minutes

Pack the folder:

```bash
pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/threads --out ../../plugins/threads
```

1. Add `threads-1.0.0.fsd-plugin`: drop it on the Workstation window, upload it under **Settings → Plugins**, or run `flow-state add plugins/threads/threads-1.0.0.fsd-plugin`. Restart when it asks.
2. Ask a teammate, such as Researcher, for two short ideas.
3. Press **Start thread** under the reply. Ask about one of them.
4. Close the sheet, then press the message icon in the right panel's rail to find the thread again.

## Good to know

- It needs a Workstation that gives plugins its chat (`Chat` in `@flow-state-dev/workstation/plugin-ui`).
- Threads are saved with your account in Workstation, so they survive a restart and show in every window.
- A thread knows the reply it started from, not the rest of the main conversation.
- Retrying a reply writes a new one. The thread stays in the tab, and the new reply offers *Start thread*.
- Plugin Manager and Plugin Builder have no *Start thread*: they work differently from the other teammates.
- Removing the plugin takes the buttons and the tab away and leaves your main conversations untouched.

## How it is built

It uses only public slots: `workstation.replyButtons`, `workstation.panelTabs`, `workstation.sheets`, `workforce.uses` and `workforce.hooks`. It adds no tools. `kit/brief.ts` holds the two short notes that tell a teammate how a thread and its main conversation work together.

The teammate writes the message a thread passes on, and it may have read a hostile file or page first. So the main conversation never reads that message. Before its turn starts, a `workforce.hooks` block replaces the message's words with the line you typed. A line is passed on once, and a message with no line of yours behind it arrives as "left out".

That guards the way into the main conversation, and nothing else. In a thread, as in any conversation, a teammate that obeys a hostile file can still use its other tools, such as messaging another teammate. It can't file a task: a thread is opened with `createTask` turned off. And if your line sends the main conversation to that file, it reads the file itself.
