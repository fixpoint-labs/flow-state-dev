---
"@flow-state-dev/teammates": patch
---

A plugin can add buttons under a teammate's reply, beside Copy, by filling `teammates.slots.replyButtons` (FIX-3365). Its component is drawn under each finished reply of a conversation with `TeammatesReplyButtonProps`: the teammate (`workerId`), the conversation (`sessionId`), the reply (`replyId`, `text`), `openSheet(key, item?)`, and `ReplyButton`, a button that looks like Copy and shows when it does. A button that doesn't load or throws draws nothing and is reported once on the console.
