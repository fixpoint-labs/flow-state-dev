# Pull Request Reviewer

A Workstation plugin that reviews the pull requests your coding tasks open. Each commit gets one review
on GitHub. The coding task reads it and fixes what it found, and the fix is reviewed too.

It reviews up to three commits of a pull request, and up to five while something serious is left. After
that you're asked what to do.

## Add it

From a checkout of this repository:

```bash
flow-state pack plugins/pull-request-reviewer
flow-state add pull-request-reviewer-1.0.0.fsd-plugin
```

Restart Workstation. The plugin needs what coding tasks already need, a GitHub sign-in and a model, and has
no settings of its own. It runs on your default model.

## What to know

- **It reviews in every repository your coding tasks work in**, under your GitHub account, or your agents'
  account if they have one. The first line of a review names this plugin. It is always a comment, never an
  approval.
- **Adding it lets it steer your coding tasks.** They act on its reviews without asking you first, though
  they otherwise listen only to the reviewers you list.
- Each finding has a priority, from P0 (must not merge) to P3 (minor), and the most urgent come first.
- It reads the diff, not the whole repository, and doesn't run the code. A very large change is reviewed
  in part, and the review lists the files it didn't read.
- If the coding task is gone when a review finds something, you're asked who should fix it.
- To stop the reviews of one pull request, answer *Stop reviews* when you're asked, or set *whoFixes* on its
  work item. Turn the plugin off to stop them all.
- Other plugins can review beside it. Each commit still gets one review, which says who found what. If one
  reviewer fails, nothing is posted and you're asked.
