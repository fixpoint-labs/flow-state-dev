---
"@flow-state-dev/app": patch
"@flow-state-dev/teammates": patch
---

Settings takes you to *Approve and restart* when you remove a plugin or turn one off, where a long plugin list used to hide it below the screen (FIX-3416), and each waiting plugin says so in the list. When the server refuses a plugin change, a restart or a saved setting, the page now gives the server's reason instead of only the status, such as which address to open the app from.
