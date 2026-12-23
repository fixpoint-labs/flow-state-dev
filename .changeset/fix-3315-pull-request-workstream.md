---
"@flow-state-dev/workforce": minor
"@flow-state-dev/workstreams": minor
"@flow-state-dev/teammates": minor
---

Every pull request a coding task opens can be reviewed to its merge by one workstream (FIX-3315).

- **`pullRequestWorkstream({ review, github })`** (workforce) is a workstream of three milestones: `reviewed` (your `review` act reviews the current head), `checksGreen` (the head's required checks, as a whole, each a check run or a commit status) and `merged`. A push goes back to `reviewed`, three rounds at most; then the user picks one more round or stop, with a note. A close unmerged ends it. Its judges read GitHub as the user; an event only says when to look again.
- **`followPullRequest({ workstream })`** opens it, by key, in the session that recorded the pull request, for a run that works a task, with its own follow of reviews, checks, pushes and the close from any sender. The task's own follow is unchanged. The workstream steers the task only at the cap and with the user's answer. A failed or cancelled task's workstream ends not done.
- **`workstreamMessages(installation)`** is the workstreams kit's `onMessageReceived` for a Workforce app; `githubTrustedReviewers().follow(github, { workstream })` passes it through.
- **`pullRequestWorkstreamKit({ review, github, installation })`** is the workstream with the workstreams kit that serves it, for a host: install `kit` after the workforce kit and pass `workstream` to the follow.
- **GitHub events:** a pushed pull request is a `push` event, from the webhook's `synchronize` and from the poll (once per head).
- **Workstreams:** a verdict may move to `"end"` (ended, not done); a milestone's `answers` lists what the user may answer; `onQuestion` and `onAnswer` are told each question and answer; `end` while the user is asked takes the question out of the Inbox.
- **Teammates:** `pullRequestReview` on the host turns the workstream on.

Docs: apps/docs/docs/build/workstreams.md (a section, "Reviewing every pull request"); packages/workforce/README.md (the Pull Request workstream's exports)
