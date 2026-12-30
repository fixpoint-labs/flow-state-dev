---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/client": minor
"@flow-state-dev/workspace": patch
"@flow-state-dev/tools": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/projects": patch
---

A resource's content can be a file (FIX-367). Save one with `ref.writeFile({ bytes, mediaType, filename })` and read it back with `ref.readFile()`; a page gets it as a `Blob` with `client.resources.getCollectionResourceFile(sessionId, ref, topic)` or `getResourceFile(sessionId, ref)`. Whoever can read the resource can read its file, and the file goes when the resource, its entry or its session is deleted. An agent's content tools say that a resource is a file, and refuse to write text over one.

`ResourceContentResponse.content` is typed `string | null`: it is `null` for a file, whose type, name and size are in `file`. An attachment that is not a PNG, JPEG, WebP or GIF now downloads instead of opening in the browser. On a host that loses its disk, a block that keeps a file on that disk is refused with `attachments_unavailable`, as an upload already was. Pass `resourceContentOf(stores)` from `@flow-state-dev/engine/host` to `clearShadowedReferences` in place of `stores.content`, so a reference stored as a file is deleted with its bytes. A run that outlives its session's delete can no longer change that session's resource content: the write is refused with `session_not_found`.

Docs: `concepts/resources.md`, `build/send-files-with-a-message.md`, `reference/resources.md`, `reference/client.md`, `reference/http-api.md`.
