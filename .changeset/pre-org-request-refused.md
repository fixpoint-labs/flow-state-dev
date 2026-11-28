---
"@flow-state-dev/engine": patch
---

A request record stored before organizations were required is refused at every entry point and never takes its session's organization (FIX-2942): its owner gets `409 migration-required` from the request routes (status, stream, abort, retry, continue, resume, answer) and from an action that reuses its request id, and a direct `host.dispatch` or `runAction` reusing that id throws `UnattributedOrgError`; anyone else gets the unknown-id answer, and the request listings leave the record out. In an app where nothing authenticates, every request route answers `409 migration-required` for such a record and the listings leave it out. Nothing is written to it. Reset such data; no migration is provided.

Docs: the authentication reference (a request from before organizations is refused to its owner as `migration-required`, including when an action reuses its id).
