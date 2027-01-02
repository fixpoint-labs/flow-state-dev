# app-kit › a plugin's item goes to a teammate, by its name

**Issue:** FIX-3580
**Outcome:** The user points any teammate at something a plugin holds by naming it in the message box, or from the item itself, and the teammate gets its text. The user can find the same item in ⌘K, and open it again from the message. A plugin can't offer what it keeps to itself.
**Input:** Two plugins, packed and installed in a fresh folder as a user's are. `shelf` keeps a book as one record. `cabinet` keeps all its titles in one record and each text in another. Their titles and texts are made up per run, and one title holds a `/`. A third, `crate`, offers one thing from a flow that also holds its own log, which neither view declares. Held-out: a real note and a real artifact, which Knowledge Hub and Artifacts run this on in their own pull requests.
**Signal:**
- `teammate-has-it`: typing narrows the list to the one item, and what the model is asked holds the item's whole text under its title, and no text of an item that wasn't picked. Once for Chief of Staff, once for a coding agent it files a task on: there, what the Codex program is sent.
- `opens-again`: after a reload, the item on the sent message opens a page that shows its text.
- `from-the-item`: the same as `teammate-has-it` through *Use in a conversation*, in a new conversation and in one from before, with nothing asked until the user sends.
- `found-by-switcher`: ⌘K lists the item by name, a pick opens its page showing its text, and nothing is attached or asked.
- `internal-stays-out`: `crate` is off after the start and its row names the log and `userVisible`. With the log marked, it is on and offers its thing.
**Anti-game:** The name on the message and the words in the box can both be right while the teammate gets nothing, so neither is a signal: what was sent is read where the model is asked, and where the Codex SDK writes to its program. Workstation's pages are built before either plugin exists, and its code names neither plugin nor its views.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-item-goes-to-a-teammate/run.mts`
**Controls:**
- `GOAL_CONTROL=name-only`: a picked item goes as its name alone. Must fail `teammate-has-it` and `from-the-item`.
- `GOAL_CONTROL=skip-declaration`: the start doesn't check what a plugin offers. Must fail `internal-stays-out`.
- `GOAL_CONTROL=before`: the page as it was on `main` before this, over the same plugins. Must fail the other four, each where it looks for the item.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-02 | FIX-3580 (pre-push) | n/a | FAIL (expected) | `name-only`: `teammate-has-it` for both teammates, `from-the-item` in both conversations |
| 2027-01-02 | FIX-3580 (pre-push) | n/a | FAIL (expected) | `skip-declaration`: `internal-stays-out`, the plugin is on and offers its thing |
| 2027-01-02 | FIX-3580 (pre-push) | n/a | FAIL (expected) | `before`: the other four, and `internal-stays-out` as the page offers nothing |
| 2027-01-02 | FIX-3580 (pre-push) | n/a | PASS | all five signals |
