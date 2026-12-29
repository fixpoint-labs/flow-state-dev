# FIX-3353 · Decisions

[Spec](SPEC.md) · **Decisions**

Two decisions are the sign-off. What was settled before this spec is under
[decided, not asked](#decided-not-asked).

```mermaid
flowchart TD
  I["FIX-3353"] --> D1["D1 · the task hears the reviews Teammates posts"]
  D1 -.->|"two setup steps, silent without them"| X1["a second GitHub account"]
  D1 -.->|"breaks the epic's ER-7"| X2["the workstream tells the task the findings"]
  I --> D2["D2 · the plugin judges, our code reads and posts"]
  D2 -.->|"a fooled reviewer can post anything"| X3["hand the plugin a GitHub call function"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A coding task hears the reviews Teammates itself posts; adding a reviewer plugin grants it

Your rule is that only the accounts you list wake a coder ([FIX-2789](https://linear.app/fixpoint-labs/issue/FIX-2789),
[FIX-2873](../FIX-2873/DECISIONS.md)). This is a deliberate exception to it. A task also ignores its
own GitHub account, so that it never answers itself, and with one account the app's review looks
like the task's own action.

| | |
|---|---|
| **Instead of** | A second GitHub account for the agents, and your own login on the reviewers list |
| **Because** | Most people have one account. A second account alone isn't enough: the list, empty at first, drops the review too. Miss either step and reviews appear that nothing acts on, with no error |
| **How it knows** | By a digest of the review's exact text, saved before it is posted, and the account that posted it. Not by the review's id: anyone who can write to the repository can edit a review, and GitHub still names the first author. An edited one no longer matches, so it gets no exception |
| **Locks in** | Adding a reviewer plugin is trusting it to steer your coding tasks. Every later change to who may wake a coder has to keep this exception |

![D1 trade-off: the task hears the reviews Teammates posts, chosen, beside requiring a second GitHub account and a reviewers list entry. Decided by what happens with one account: a fix, or silence. The price is that adding the plugin trusts it to steer coding tasks](figures/d1-one-account.svg)

It comes down to one account: with the alternative, the review is posted and nothing happens.

**What would change my mind:** you want agents on their own GitHub account in every install
anyway, or adding a plugin shouldn't by itself be enough to wake a coder.

<a name="d2"></a>
## D2 · A reviewer plugin only judges; our code reads the diff and posts

| | |
|---|---|
| **Instead of** | Handing the plugin a function that calls GitHub for this pull request |
| **Because** | A diff is text written by others, and can mislead a reviewer. Here the worst a diff can cause is a wrong review: one per head, never an approval, on that pull request only. It says which plugins wrote it, since it appears under your name |
| **Locks in** | What a judge is given (title, description, changed files with their diffs, files left out) and returns (a summary, and findings by priority, file and line). Other people's plugins, and hosts without Teammates, will depend on it. One that needs the whole repository, or to run tests, needs a wider contract later |

![D2 trade-off: the plugin judges and our code posts, chosen, beside handing the plugin a GitHub call function. Decided by what a misleading diff can cause: a wrong review, or anything the reviewer is fooled into posting. The price is a reviewer that sees only the diff](figures/d2-plugin-judges.svg)

It comes down to a misleading diff: here it can cause a wrong review and nothing else.

That is about the diff, not the plugin. A plugin's own code runs in the Teammates process, with no
sandbox. The show-and-ask when you add one is the gate for that.

**What would change my mind:** the first reviewer we want has to read files outside the diff.

## Decided, not asked

- **Settled by Jake, 2026-12-22.** The reviewer is its own first-party plugin in top-level
  `plugins/`. It neither waits for nor builds on #6581. Teammates gets one slot; filling it turns
  the workstream on; unfilled, nothing changes.
- **Settled by Jake, 2026-12-28.** The slot takes several reviewers, so that a security plugin, for
  example, can review beside the first-party one. It took one before, and refused a second.
- **Settled by Jake, 2026-12-28.** Every finding has a priority. It goes in now because other
  people's plugins will depend on what a judge returns, and the Work Items epic
  ([FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435)) gives a pull request more rounds only
  for P0 and P1. Rounds don't change here.
- **The four priorities.** P0 must not merge: it loses data, opens a security hole or breaks what
  works. P1 is a real bug to fix before the merge. P2 is worth fixing and could wait. P3 is minor. The
  reviewer decides which. A judge that leaves it out has failed, like any other bad answer.
- **A judge isn't given the work's goal yet.** Work Items
  ([FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435)) adds it as an optional field, since only
  it gives a pull request a goal. A judge written before then keeps working: it drops a field it doesn't
  declare.
- **Several reviewers, one review per head.** They get the same diff, run side by side and don't see
  each other's findings. Each one costs a model call per head. The first line names all of them, in
  the order the host loads them, and each finding names its own. Two that report the same line both
  stay: merging them would take another model call, which could drop one.
- **They share the body's space.** The summaries split the room that one has now. The most
  urgent findings come first, whoever found them. Those of one priority are taken from each reviewer
  in turn, so one with many can't crowd out the others.
- **One failing means the head isn't reviewed.** Nothing is posted, and the person is asked, with the
  reviewer's name and the reason. "One more round" asks all of them again.
- **One reviewer contract, in Workforce.** `pullRequestWorkstream({ reviewers })` takes the judges,
  each with the name its findings carry.
  Workforce reads, checks, posts and records, beside `operatorGitHub` and `reviewReplies`, whose
  authenticated post it shares. Teammates passes the slot's fills through. Were a reviewer still an
  act that posts, a host's own review would never be on record, so `reviewed` would never pass.
- **The slot replaces the option.**
- **One body, no line comments.** Each line comment is its own event: another wake, another of the
  task's 30 deliveries an hour, and a conversation. Some repositories block a merge on open ones,
  and Teammates gives its coding runs no way to answer.
- **The body stays under the 4,000 characters an event carries**, so what is digested is what the
  task reads. Findings that don't fit are left out whole, and it ends "N more findings not shown".
- **The digest is of the exact text, with nothing normalized.** GitHub returns a review body as it
  was sent ([measured](#settled)). If that ever changes, the review isn't recognised and the
  person is asked: loud, not silent.
- **The record is keyed by pull request, off the follow**, whose row each refollow replaces. It is
  org-scoped and server-only, like the index routing reads: routing runs as the service, which
  can't read a user's rows. Each entry names its user, and admits only that user's follow; its
  head; its account; and whether it has findings. **Written** by the act, before it posts.
  **Read** once per event before the screens run, in routing and again at delivery, and by the
  `reviewed` judge. The first review it matches binds it, by that review's object id, and it
  matches no other after, so a copy of our text wakes nobody. Both screens read the mark that
  lookup sets; no event can carry it in.
- **No findings, no wake.** The review is posted and counts as reviewed. The mark is set only for
  one with findings.
- **`reviewed` counts only the app's review.** Today any submitted review on the head passes it.
- **A failed review asks the person at once, with the reason.** Rounds loop with no delay, so
  three tries would all go on the same missing key. The act returns the reason and never throws;
  the judge reads it and asks. "One more round" tries again.
- **GitHub down is the same case.** Today the judge throws after the act is marked done. The next
  event on the pull request runs the judge again, finds no review and goes round, so the head is
  reviewed then. With no later event it is never reviewed, and nobody is told. So `reviewed`
  retries its reads for a short while, then asks.
- **Bounds.** Large diffs are cut by whole files; if none fits, the review says so and lists them.
  The head is read again before posting: moved or closed, nothing is posted. Always `COMMENT`, since a
  model's approval could satisfy a merge rule. The model is the install's default.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Recognise the review by its id | Survives an edit by someone else, who could then steer the task. An id also exists only after posting, unless we use GitHub's pending reviews, which nobody has tried here |
| Hear the account's own reviews, but not its comments | The closest simpler option: no record. But a coding run that posts a review against its brief would steer itself, and could pass `reviewed` |
| Mark the review with hidden text | Anyone who can comment can copy it |
| One review per reviewer | Each is its own event, so the task is woken once for each and may fix one finding before it has read the next |
| Post what the others found when one reviewer fails | The head would count as reviewed with, say, its security review missing |
| Line comments as well, for people to read | They repeat the body, and leave conversations open |
| Tell the task the findings directly | Breaks [ER-7](../../epics/FIX-3307/DECISIONS.md): reviews reach the task by GitHub only |
| Build the reviewer in, no plugin | It spends model money on every push for people who didn't ask |

## Settled

- **A plugin's fill can turn the workstream on, though that kit is built before fills are
  resolved** — **CONFIRMED** by [`poc/slot-to-workstream`](poc/slot-to-workstream/README.md). Its
  fill is a whole act, the old shape, so it says nothing about the judge-only contract.
- **One account drops the review** — **CONFIRMED**, same POC: `the subscriber's own action`.
- **Two accounts alone fix it** — **REFUTED**, same POC: `"operator" isn't a trusted reviewer`.
- **GitHub returns a review's body unchanged** — **CONFIRMED** on a real repository, 2026-12-23:
  blank lines, trailing spaces and newlines, CRLF, a tab, an emoji, a combining accent, a code
  fence, a mention and an HTML comment all came back identical. Bodies of 4,000, 60,000 and 70,000
  characters were stored whole.
- **A pull request's author can post a `COMMENT` review on it** — **CONFIRMED** from existing
  pull requests in this repository.

<a name="analysis"></a>
## Analysis

2026-12-23 · by a fresh agent, reported through the coordinator · **Right direction; how the review
is recognised was wrong.** This replaces the author's own pass on the draft.

1. **Reuse** — reuse the workspace package's diff budgets. Folded.
2. **Prior art** — nothing reported.
3. **Other shapes** — one body, not line comments; a digest, not ids. Folded.
4. **New factors** — D1 is an exception to FIX-2789. Folded.
5. **Necessity** — not questioned.
6. **Ergonomics** — the author's snippet used an API that doesn't exist. Folded.
7. **Concerns** — failures that burn rounds or go silent: folded. Distribution: FIX-3399.

## How it got here

- **Draft** — a slot replaces the option; Teammates posts, and recognises its review by id.
- **Review 1** — recognised by exact text, because an edit keeps the id. One body, because each
  line comment woke the task. One reviewer contract, in Workforce. The record left the follow's
  row, because a refollow replaces it. A failure asks at once, because it could go silent.
- **After approval** — the slot takes several reviewers, which share one review. The implementation
  already open on the earlier text (#6914) has to follow, and its goal check runs again.
- **After that** — each finding has a priority, and the most urgent come first.

## For the implementer

- Reuse `packages/workspace`'s patch and file budgets (`MAX_PATCH_CHARS`, `MAX_DIFF_FILES`).
- `.changeset/fix-3315-pull-request-workstream.md` advertises the old `review` and
  `pullRequestReview`. Update it.
- A plugin that installs its own `workstreams` kit clashes with Teammates': a kit installs once.
- No packed plugin imports `teammates/kit` yet. Test that first.
- Test recognition after a refollow made the way production makes it.

**Open: none.**
