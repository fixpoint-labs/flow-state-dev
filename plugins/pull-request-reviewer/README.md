# Pull Request Reviewer

A Teammates plugin that reviews the pull requests your coding tasks open. Each push gets one review on
GitHub, up to three. After that you're asked: one more round, or stop. The coding task reads the review
and fixes what it found.

## Add it

From a checkout of this repository:

```bash
teammates pack plugins/pull-request-reviewer
teammates add pull-request-reviewer-1.0.0.fsd-plugin
```

Restart Teammates. It needs what coding tasks already need, a GitHub sign-in and a model, and has no
settings of its own. It runs on your default model.

## What to know

- **Adding it lets it steer your coding tasks.** They act on its reviews without asking you first, though
  they otherwise listen only to the reviewers you list.
- The review is posted from your GitHub account, or your agents' account if they have one. Its first line
  names this plugin. It is always a comment, never an approval.
- Each finding has a priority, from P0 (must not merge) to P3 (minor), and the most urgent come first.
- It reads the diff, not the whole repository, and doesn't run the code. A very large change is
  reviewed in part, and the review lists the files it didn't read.
- Turn the plugin off and its reviews stop.
- Other plugins can review beside it. Each push still gets one review, which says who found what. If one
  reviewer fails, nothing is posted and you're asked.
