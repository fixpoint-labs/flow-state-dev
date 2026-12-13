---
"@flow-state-dev/teammates": patch
---

Teammates' team now includes the workers and enabled plugins in your own `~/.flow-state/` and in the folder's `.flow-state/` once that folder is trusted, read at each start (FIX-3207).

- **Add a worker** with a `WORKER.md` under `.flow-state/workforce/` (for example `teams/teammates/workers/proofreader/WORKER.md`), in the folder or in `~/.flow-state/`. After a restart it is on the list, and Chief of Staff can hand it work. A folder nobody trusted is not read; the install report at start names it.
- **A plugin added with `teammates add`** installs at the next start: its workers join the team, and its kit gets the settings saved on its settings page.
- **The built-in workers' names are reserved**, and so are `delegates` and the reviewers' tool (`capabilities.githubReviewers`). A worker in either folder that claims one stops the start, naming its file. To give a repository its own coding brief, add a worker under a new name.
