---
"@flow-state-dev/client": patch
"@flow-state-dev/react": patch
"@flow-state-dev/app": patch
"@flow-state-dev/workstation": patch
---

A screen that is opened again shows what it last showed at once, and is read anew behind it (FIX-3586). `useView` and `useSessionFeed` start from the page's last answer for the same view or session, and return `kept`, which is `true` until a fresh read lands: wait for `false` before you say that something is missing or act on the answer. A last answer that was empty isn't shown: that there is still nothing waits for the read (`saysNothing` tells it, for a page that keeps answers of its own). A UI fill that was already loaded draws at once when its slot is drawn again. In Workstation, opening a task, a conversation, Settings or Plugins, and the app's own first load, no longer draw half a screen: what was shown before is there at once, and the first time one loading shape stands for the whole of it.
