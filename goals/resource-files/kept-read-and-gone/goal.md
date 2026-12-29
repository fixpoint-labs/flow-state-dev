# resource-files › it is kept, read and gone with its resource

**Issue:** FIX-367
**Outcome:** An app or plugin saves a file to a resource with one call. On any server of the app, whoever can read the resource gets the same bytes back, in a block and in the browser, and the file is gone when the resource is deleted.
**Input:** Files made from a new random seed each run: random bytes under four types, one 7 bytes under the 20 MB limit, and a random picture of a random width. Held-out: any type and any size up to the limit must pass. Two server processes share one SQLite file and a blob store that runs as a third process, reached only through the `BlobStore` interface. A third server is the app on Vercel's adapter.
**Signal:** seven legs over HTTP.
- **a:** four files saved on server A read back on server B byte for byte, with their type (`a:same-bytes`).
- **b:** an org member reads an org file they did not save (`b:org-member`). A file its owner gets (`b:owner`) is refused, on the same request, to another user, to the same user id in another org, and, for a session's file, to the same session id in another tenant (`b:refused`).
- **c:** a saved SVG and HTML page arrive as downloads with `nosniff`, and a PNG inline (`c:safe`).
- **d:** after a second save the new bytes read back (`d:replaced`) and one file is stored (`d:one-file`).
- **e:** files were stored (`e:stored`); then a second flow deletes the entry on the other server (`e:entry`), or the session is deleted (`e:session`), and none is. The deleted entry's file answers 404 (`e:unreadable`).
- **f:** the server on Vercel, with a store on its own disk, refuses a resource file and a file kept for the user with `attachments_unavailable` (`f:refused`, `f:kept-refused`) and holds no content row and no file (`f:nothing-added`).
- **g:** in Chromium, a page on the shipped client decodes the picture at its own size (`g:seen`), and shows a text entry that the code before this change saved (`g:old-text`).

**Anti-game:** the reader is never the process that wrote. Bytes are compared with bytes the runner makes itself, and none of them is valid text. "Gone" counts the files on the blob process's disk, not references, and first requires that they were there. The old text is written by the old commit's own tree and install, not by a row this runner shapes. Every refusal is paired with its owner's 200 for the same request.
**Model:** n/a. No generator; the path under test is the stores, the routes and the client.
**Run:** `pnpm tsx goals/resource-files/kept-read-and-gone/run.mts`. The first run installs the old commit's tree in the temp folder (about a minute).
**Controls:**
- `GOAL_CONTROL=as-text` saves with `writeContent`, as before: must fail `a:same-bytes`. Runs leg a.
- `GOAL_CONTROL=kept-by-hand` saves with `keepBytesForUser` and puts its reference in the resource: must fail `b:org-member`, `e:entry` and `e:session`, nothing else. Runs legs b and e.
- `GOAL_CONTROL=no-disk-check` removes the shared host-disk check at load time: must fail `f:refused`, `f:kept-refused` and `f:nothing-added`. Runs leg f.

Legs c, d and g, and `b:refused`, have no named control. Each was shown able to fail by a source mutation; see the log. One case was not shown on its own: with tenants sharing one session key, the run stops earlier, when the second tenant's session is refused (409).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-29 | ea9b70103 | n/a | FAIL (expected) | `CONTROL HELD` for each: `as-text` red exactly `a:same-bytes` (all four files); `kept-by-hand` red exactly `b:org-member` (404), `e:entry` (1 left, twice) and `e:session` (2 left); `no-disk-check` red exactly `f:refused`, `f:kept-refused`, `f:nothing-added` (1 row, 2 files). |
| 2026-12-29 | ea9b70103 | n/a | FAIL (expected) | Mutations, one leg each: every type served inline fails `c:safe` (SVG and HTML); a replaced file not dropped fails `d:one-file` (2 stored); the client asking the content route for a file fails `g:seen` and stops the page before its text; stored text dropped by the reader fails `g:old-text`; one user bucket for everyone fails `b:refused` for another user and for the same user in another org. |
| 2026-12-29 | ea9b70103 | n/a | PASS | All seven legs. 20,971,513 bytes saved on A and read on B. |
| 2026-12-29 | 9955d1056 | n/a | FAIL (expected) | After the review's fixes and a merge of main: all three controls again `CONTROL HELD`, red on the same ids as above. |
| 2026-12-29 | 9955d1056 | n/a | PASS | All seven legs, on the same code. |
| 2026-12-29 | c451e7a9f | n/a | FAIL (expected), then PASS | After the PR review's fixes: all three controls `CONTROL HELD` on the same ids, then all seven legs pass. |
