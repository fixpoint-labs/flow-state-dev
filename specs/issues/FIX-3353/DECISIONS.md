# FIX-3353 · Decisions

[Spec](SPEC.md) · **Decisions**

Two decisions are the sign-off. Three things were settled before this spec and are listed under
[decided, not asked](#decided-not-asked).

```mermaid
flowchart TD
  I["FIX-3353"] --> D1["D1 · the task hears a review Teammates posted"]
  D1 -.->|"two setup steps, silent without them"| X1["a second GitHub account"]
  D1 -.->|"breaks the epic's ER-7"| X2["the workstream tells the task the findings"]
  I --> D2["D2 · the plugin judges, Teammates reads and posts"]
  D2 -.->|"a reviewer can post anything, anywhere"| X3["hand the plugin a GitHub call function"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The task hears a review Teammates posted, whatever account posted it

With one GitHub account, the review and the coding task's own comments carry the same name. The
task drops whatever that name does, so that it never answers itself. The review is dropped with it.

| | |
|---|---|
| **Instead of** | Requiring a second GitHub account for the agents, and the person's own login on the reviewers list |
| **Because** | Most people have one account. Two accounts aren't enough by themselves: the reviewers list, empty at first, drops the review too. Miss either step and reviews appear that nothing acts on, with no error |
| **How it knows** | By the ids of the review and its comments, which Teammates writes down when it posts. Never by words in the review, which anyone can copy |
| **Locks in** | Adding a reviewer plugin is trusting it to steer your coding tasks. The rule "a task never hears its own account" has one exception, which every later change to those screens must keep |

![D1 trade-off: the task hears reviews Teammates posted, chosen, beside requiring a second GitHub account and a reviewers list entry. Decided by what happens with one account: a fix, or silence. The price is that adding the plugin trusts it to steer coding tasks](figures/d1-one-account.svg)

It comes down to one account: with the alternative, the review is posted and nothing happens.

**What would change my mind:** you want agents on their own GitHub account in every install
anyway, or adding a plugin shouldn't by itself be enough to steer a task.

<a name="d2"></a>
## D2 · The plugin only judges; Teammates reads the diff and posts

| | |
|---|---|
| **Instead of** | Handing the plugin a function that calls GitHub for this pull request |
| **Because** | The limits hold for every reviewer, not only ours: comments, never an approval; one review per head; one pull request; a first line that says which plugin wrote it, since it appears under the person's name. A reviewer is then one block |
| **Locks in** | What a reviewer plugin is given (title, description, changed files with their diffs, files left out) and returns (a summary, comments by file and line). Other people's plugins will depend on it. A reviewer that needs the whole repository, or to run tests, needs a wider contract later |

![D2 trade-off: the plugin judges and Teammates posts, chosen, beside handing the plugin a GitHub call function. Decided by what a bad reviewer can do: write a wrong comment, or post anything on the pull request. The price is a reviewer that sees only the diff](figures/d2-plugin-judges.svg)

It comes down to a bad reviewer: here the worst it can do is a wrong comment.

This limits what a reviewer is *handed*. A plugin's kit is code in the Teammates process, so it
isn't a sandbox. The show-and-ask when a plugin is added stays the gate for that.

**What would change my mind:** the first reviewer we want has to read files outside the diff.

## Decided, not asked

- **Settled by Jake, 2026-12-22.** The reviewer is its own first-party plugin in top-level
  `plugins/`. It neither waits for nor builds on #6581. Teammates gets one slot; filling it turns
  the workstream on; unfilled, nothing changes.
- **The slot replaces the option.** Two ways in would need a rule for when both are used.
- **The slot takes one fill.** It is a list only so that two can be refused by name at start.
- **"Did the app post this?" is one check with one writer.** The act writes the ids; the
  own-account screen, the trusted-reviewers screen and the reply rule all ask it. Every rewrite of
  a task's follow keeps the ids, a refollow included.
- **The id is written before the review is visible.** The five-minute poll remembers what it
  refused, so an id written late is a review lost. The expected route is GitHub's pending review:
  create, note the ids, submit. If the person has an unsent review of their own on that pull
  request, GitHub refuses a second. The round then fails and says so; theirs is never deleted.
- **Always `COMMENT`.** An author can't approve their own pull request, and a model's approval
  could satisfy a merge rule.
- **The diff is untrusted text.** The reviewer has no tools and answers in a fixed shape.
  Teammates checks that shape; a comment on a line outside the diff goes in the summary. A
  misleading diff can still produce a misleading review, which the task then reads.
- **Bounds.** One model call per round. New heads and retries share the
  workstream's three rounds; then the person is asked. The diff is cut to a
  budget by whole files, and the review lists the files left out. If no file fits, nothing is
  posted.
- **A failed review returns a line, never throws.** The workstream logs it, sees no review on the
  head and goes round again. A throw would leave it waiting with nobody told.
- **`reviewed` counts only the app's review.** Today any submitted review on the head passes it, so
  a failed review beside someone else's would count as done.
- **The head is read again before posting.** Moved or closed: nothing is posted.
- **The model is the install's default.** The plugin names none.

## Considered and dropped

| Alternative | Why not |
|---|---|
| The workstream tells the task the findings | Breaks [ER-7](../../epics/FIX-3307/DECISIONS.md): reviews reach the task by GitHub only. Two paths would wake it twice |
| Mark the review with hidden text and look for that | Anyone who can comment can copy it |
| Let the task hear everything from its own account | It would answer its own replies |
| Build the reviewer into Teammates, no plugin | Simplest, but it spends model money on every push for people who didn't ask |
| Post from a GitHub App | A second identity to register. Same setup cost as a second account |

## Settled

- **A plugin's fill can turn the workstream on, though that kit is built before fills are
  resolved** — **CONFIRMED** by [`poc/slot-to-workstream`](poc/slot-to-workstream/README.md).
  Filled: served. Unfilled: not. Two fills: refused, naming both.
- **One account drops the review** — **CONFIRMED**, same POC: `the subscriber's own action`.
- **Two accounts alone fix it** — **REFUTED**, same POC: `"operator" isn't a trusted reviewer`.
  D1's alternative costs two steps because of this.
- **A pull request's author can post a `COMMENT` review on it** — **CONFIRMED** from existing
  pull requests in this repository, read through GitHub's REST API.
- **The existing goal still passes with the reviewer handed in by a slot fill** — **PASS**, all three
  legs of `goals/workstream-kit/pull-request-reviewed-to-merge/`, with a scripted reviewer and a
  scripted GitHub. Its control wasn't re-run on the patched host.
- **Not checked:** the pending-review route on live GitHub. If it fails, the id must be written
  before visibility another way; D1 stands.

<a name="analysis"></a>
## Analysis

2026-12-23 · watermark 2026-12-20 (the epic's last analysis) · **Right approach.** Run by the
author, not a fresh agent: none could be started from this session.

1. **Reuse** — the slot and the act compose existing pieces; the record is new, because no
   setting on a subscription separates the app's review from the task's own comments.
2. **Prior art** — not researched; no decision turned on it.
3. **Other shapes** — five, in *Considered and dropped*.
4. **New factors** — #6581 is no longer the reviewer, and FIX-3316's closure host uses the option
   this removes. Folded.
5. **Necessity** — without it, an installed Teammates can't use the epic's workstream.
6. **Ergonomics** — two commands for a person, one block for an author.
7. **Concerns** — no address for first-party plugins outside a checkout. Recorded in the debt.

## How it got here

- **Draft** — framed as making the workstream reachable from an install. A slot replaces the
  option, and Teammates posts and recognises its own review.

**Open: none.**
