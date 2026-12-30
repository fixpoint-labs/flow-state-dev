---
"@flow-state-dev/engine": patch
---

A key that a browser sends for a collection entry is read the way a block's key is (FIX-3400). Before, a write through the default write flow could store an entry under a key such as `files/a//b` or `files/../x`, which no block can read. Now `files/a//b` means `files/a/b`, a key with `..` or a control character is refused (`400` on the session routes), and the session routes take a short topic on a pattern with a parameter, such as `notes/[id]`.
