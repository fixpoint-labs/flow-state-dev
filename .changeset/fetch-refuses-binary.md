---
"@flow-state-dev/tools": patch
---

The built-in `fetch` provider now refuses binary responses, such as images, PDFs, archives and `application/octet-stream`, with a `fetch_unsupported_content` error (`errorType: "unsupported"`, not retryable) that names the content type in its message and in `details.contentType`. The body isn't downloaded. Before, the bytes were decoded as text and parsed as HTML, so the page came back garbled or failed with an unclassified error (FIX-3525). HTML, XML, JSON and other text responses read as before.
