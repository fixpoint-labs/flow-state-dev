---
"@flow-state-dev/harness-manager": patch
---

A run's question file and an issue's spec are read without following a link (FIX-3069).

- **A run's question file is refused when it is a link, sits in a folder reached through a link out of the checkout, is not a regular file, or is longer than 32 KB.** Its read throws, naming the file and why, where it used to read through a link and had no size limit. A missing or blank file still reads as no question. The manager already turns a thrown read into a failed attempt with the reason on the task.
- **The issue spec brief (`issueSpec`) opens the spec without following a link at the file, and only when it is a regular file.** A FIFO or other special file at the spec path is reported in the brief as not a regular file instead of stalling it. A spec linked to another file inside the checkout still reads, and a long spec is still cut at 64 KB.
- **Reply drafts are refused when the checkout's `.fsdev` folder is itself a link out of the checkout.** A run folder is now checked against the checkout's real path rather than `.fsdev`'s.

Docs: packages/harness-manager/README.md (the question file's limits)
