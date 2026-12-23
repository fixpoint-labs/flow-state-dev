---
"@flow-state-dev/workforce": minor
---

A worker's settings take `delegatesExcept`: ids of workers it can't hand tasks to, whatever its `delegates` or a conversation's own list says (FIX-3295). With `delegates: all`, it keeps every later hire and leaves out the ones you name. It applies on the next filing, in open conversations too, and adding an excepted worker to one conversation is refused by name.

- Asking for a conversation's delegates (`listDelegates`, or the delegates view) no longer copies the worker's list into the conversation, so a later change to the worker's `delegates` reaches it. Adding or removing a delegate still does.
- `delegates` and `delegatesExcept` are always on a worker's `roster()` settings, on any flow.
- A worker flow that writes its own settings schema, rather than extending `workerConfigSchema()`, must accept `delegatesExcept`; without it the app refuses to start, naming the key.

Docs: the `WORKER.md` reference and the Workforce delegates page.
