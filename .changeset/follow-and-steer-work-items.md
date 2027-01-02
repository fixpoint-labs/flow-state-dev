---
"@flow-state-dev/work-items": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workstation": minor
---

Workstation has a *Work* tab (FIX-3539). Its list has every open piece of work under its type, with what waits on you first, and folds away what's done and what nobody here has started. An item opens on its own page: its goal, its question, its milestones, criteria, tasks, links, history and the conversation with its orchestrator, with *Start*, *Stop*, *Take over*, *Cancel* and *Reopen*. *New issue* adds one by hand and starts it. Everything is live, for everyone who has the page open.

A question an item has for you is also a card at the end of your conversation with the teammate that leads the team, and an answer in either place clears both. Tasks for the same item sit together under its name. A teammate's *Pull requests* tab now reads the pull requests' shared records, so every screen says the same of one; a pull request from before there were shared records gets one when the tab is opened.

`@flow-state-dev/work-items/browser` has the views this is built on: `workItemListView`, `namedWorkItemsView`, `workItemsNeedYouView`, `workItemTasksView` and `workItemConversationView`. The `work-item` flow has two more actions: `create` adds an item as the user who sends it and can start it at once, and `follow` makes or finds the item of something at a source, such as a pull request.

Removed: `refreshPullRequests` from `@flow-state-dev/harness-manager/browser`, and the `harnesses` flow's action of that name. Use `lookAtWorkItem(client, { type: "pull-request", key })`, which reads one again for everybody.

Docs: *Following your work*, a section on the Workstation page with one screenshot of an item that waits for you (the list, the page, its buttons, where its questions show, *New issue*, *Observed*); the *Work items* guide (the browser's views, `create` and `follow`)
