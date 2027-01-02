---
"@flow-state-dev/react": patch
"@flow-state-dev/workstation": patch
---

The *Jump to latest* button stays at the bottom of a conversation (FIX-3575). After a message was sent, it could stand in the middle of the lines, raised by the space `useJumpToLatest` keeps under that message. The scrolling element now carries that space as `--feed-space`, which the registry's `ConversationScrollButton` reads.
