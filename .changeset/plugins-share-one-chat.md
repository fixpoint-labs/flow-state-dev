---
"@flow-state-dev/workstation": minor
---

Plugins can put Workstation's own conversation in their screens (FIX-3575). `Chat` from `@flow-state-dev/workstation/plugin-ui` draws a conversation with a teammate with the lines, working dots, approvals, pictures and message box the user knows from the rest of Workstation. With `people` it holds several speakers: an `@` offers them, and `ChatSpeaker` draws what each says under their face and name. Each line says when it was sent where a minute or more passed since the one before, and any other once it is pointed at; `ChatTime` puts that in a plugin's own card. `Split` puts a plugin's content and a chat about it side by side, and shows one at a time where the window is narrow. A plugin that imports any of them needs this version of Workstation or later.

Docs: the plugins page lists `Chat`, `ChatSpeaker`, `ChatFace`, `ChatTime`, `Split`, `SplitToggle` and `useSplit`, with one example of a page with a chat beside it.
