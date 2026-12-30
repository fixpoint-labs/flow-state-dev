# app-kit › a plugin's page is a place in Workstation

**Issue:** FIX-3345
**Outcome:** A person works in a plugin's own screen for an hour: a tab opens it across the main area, a reload, a link and Back return to the record that was open, and the tab says how much is left.
**Input:** `fixtures/lab.config.mts`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store and a scripted model, with one plugin, `contracts`: a page, the sidebar that opens it, and a flow that keeps approvals and counts the rest. A second, `library`, only adds eight pages. Workstation's pages are built once from a copy of its source and know no plugin. Held-out: any other page, item or count must pass too.
**Signal:**
- `a:tab`: the page and its sidebar share one tab. Pressing it shows the list on the left and the table across the whole main area.
- `a:record`: a row opens one contract, and a second window on the same address shows that contract.
- `a:back`: Back returns to the contract opened before it.
- `a:waiting`: the tab counts three, then two after an approval, with no reload.
- `a:outside`: the count goes up when a file it depends on appears in the folder, with no change in the store and no reload.
- `a:many`: with ten tabs in a short window, every one is on the rail or under More by name; one picked there opens and takes a place on the rail, and the rail stays above Settings.
- `a:errors`: the page logs no error.
**Anti-game:** A hollow pass finds the record because the first window still holds it, or a count nothing changed. So the address is opened in a new window, two contracts are opened before Back, and the count is read before and after an approval made on the page.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-page-in-workstation/run.mts`
**Controls:**
- `GOAL_CONTROL=forget-record`: the address leaves the record out. Must fail `a:record` and `a:back`.
- `GOAL_CONTROL=first-count`: the tab keeps the first count it read. Must fail `a:waiting`.
- `GOAL_CONTROL=no-recount`: a count is read again only when the store changes. Must fail `a:outside`.
- `GOAL_CONTROL=no-more`: the rail draws every tab whatever the height. Must fail `a:many`.

`packages/workstation/test/plugin-pages.test.tsx` covers opening a page from a sheet, a reply button, a section's item and ⌘K, and a narrow window.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3345 (pre-push) | n/a | FAIL (expected) | `forget-record`: a:record and a:back only |
| 2026-12-23 | FIX-3345 (pre-push) | n/a | FAIL (expected) | `first-count`: a:waiting only, the tab stayed at three |
| 2026-12-23 | FIX-3345 (pre-push) | n/a | PASS | every signal |
| 2026-12-23 | FIX-3345, tabs under More | n/a | FAIL (expected) | `no-more`: a:many only, the rail's last button ran past Settings |
| 2026-12-23 | FIX-3345, tabs under More | n/a | FAIL (expected) | `forget-record` and `first-count`: their own signals only |
| 2026-12-23 | FIX-3345, tabs under More | n/a | PASS | every signal |
| 2026-12-23 | FIX-3345, counts read again | n/a | FAIL (expected) | `no-recount`: a:outside only, the count stayed at two |
| 2026-12-23 | FIX-3345, counts read again | n/a | PASS | every signal |
