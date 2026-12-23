---
title: Hear GitHub reviews in a coding run
type: recipe
description: "Mount workforce's GitHub service flow so a coding run hears reviews, comments and failed checks on the pull request it opened, answers trusted reviewers, and stops when it merges or closes."
---

# Hear GitHub reviews in a coding run

A coding run opens a pull request, and a teammate leaves a review requesting a change. By the end, each run's session
gets the reviews, comments and failed checks on the pull request it opened, and can answer them,
until that pull request merges or closes.

Anyone can comment on a public repository, and a run acts on what it hears. So a comment or a
review reaches the run only from an account on one stored list, its trusted reviewers. A bot on
the list is heard as it is. A user on the list is heard only while they can also push to the
repository.

This page builds on a server with workforce and the harness kit
([Harnesses](../../catalog/harnesses/index.md)).

## 1. Set up the reviewer list and the GitHub connection

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { createFlowState, createWebhookTransportAdapter, githubWebhookVerifier } from "@flow-state-dev/engine";
import { codingDrainBudgetMs, harnesses } from "@flow-state-dev/harness-manager/kit";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { githubTrustedReviewers, operatorGitHub, operatorGitHubToken } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { signedInUser } from "./src/lib/auth";

const appRoot = dirname(fileURLToPath(import.meta.url));

// The SQLite store does not create its folder.
mkdirSync(".flow-state/data/app", { recursive: true });

const operator = "maya";
const repo = "/work/acme-shop";

const workspace = localWorkspaceHost({
  root: "./runs",
  remotes: { allow: [] },
  localRepositories: [repo],
  source: () => ({ kind: "repo", repo }),
});

// The one list of trusted reviewers, and the tool that changes it.
const reviewers = githubTrustedReviewers({
  operator,
  judgeModel: "openai/gpt-6-luna",
  holders: ["engineering.lead"],
});

// GitHub, read with the operator's token. Comments are filtered through the list.
const github = operatorGitHub({ operator, token: operatorGitHubToken(), reviewers });

export default createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    workforce({
      agent: { model: "openai/gpt-6-luna", uses: [reviewers.mixin] },
      // Mounts the GitHub service flow, at /api/flows/github-service/webhooks/github.
      github: { provider: github },
    }),
    // Each pull request a run opens is followed through the list, and the run's replies are posted.
    harnesses({ workspace, onPullRequestRecorded: reviewers.follow(github), replies: github.reviewReplies }),
  ],
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness()] },
  adapters: [
    createWebhookTransportAdapter({
      providers: {
        github: {
          verify: githubWebhookVerifier(() => process.env.GITHUB_WEBHOOK_SECRET!),
          eventType: (_payload, headers) => headers.get("x-github-event"),
          deliveryId: (_payload, headers) => headers.get("x-github-delivery") ?? undefined,
        },
      },
    }),
  ],
  resolvePrincipal: ({ source, request }) =>
    source === "webhook" ? { userId: "github", orgId: "acme" } : signedInUser(request),
  stores: { default: { primary: sqliteStores({ filename: ".flow-state/data/app/acme-shop.sqlite" }) } },
  dispatchDrainTimeoutMs: codingDrainBudgetMs({}),
});
```

`githubTrustedReviewers` holds the list. Until someone saves it, the list is whatever
`GITHUB_REVIEWERS` held when the server started: comma-separated logins, a bot as `name[bot]`.

```bash title=".env.local"
GITHUB_REVIEWERS=octocat,dependabot[bot]
GITHUB_WEBHOOK_SECRET=a-long-random-string
```

Run `fsdev init --trust` first.

[`operatorGitHub`](../../reference/workforce.md#operatorgithuboptions) reads GitHub as one user, the operator, with `GITHUB_TOKEN` or, without one,
what `gh auth token` prints. Only the operator's runs follow their pull requests, and another
user's run says so in its session. `readOperatorGitHubToken()` says where
the token came from, and `checkGitHubToken(token)` asks GitHub whose it is.

`workforce({ github })` serves the GitHub service flow, which hands each signed delivery to the
sessions that follow that pull request, once. `reviewers.follow(github)` is the follower the
harness kit gives each run: once a run opens a pull request, its session hears what happens on it. A merge or close reaches
the session, whoever made it, and ends the follow, so a task waiting on its pull request wakes.

`resolvePrincipal` names the organization a delivery belongs to, after the signature check has
passed. Use the organization your users sign in to. `signedInUser`, in `src/lib/auth.ts`, is your
own resolver for everyone else.

## 2. Give one worker the list's tool

Nothing in the app writes the list except its tool, `setGitHubReviewers`. A worker named in
`holders` picks it in its file:

```md title="workforce/teams/engineering/workers/lead/WORKER.md"
---
description: Plans the shop's work with you.
mixins:
  githubReviewers: [tool]
---

Plan the work with the user. Change the trusted reviewers only when they say so.
```

Tell the lead *"Also trust greptile-apps[bot] as a reviewer."* The list changes only when the operator typed the message, the message names each account and
is judged to ask for the change itself, not to repeat text copied in from elsewhere, and the
operator then approves the change in the app's Inbox screen. Once saved, the list wins over `GITHUB_REVIEWERS`, an empty list included.

## 3. Register the webhook on GitHub

In the repository settings, add a webhook:

- **Payload URL:** `https://your-app.example.com/api/flows/github-service/webhooks/github`
- **Content type:** `application/json`
- **Secret:** the same value as `GITHUB_WEBHOOK_SECRET`
- **Events:** Pull requests, Pull request reviews, Pull request review comments, Issue comments
  and Check runs.

A failed check reaches the run whoever ran it, so `github-actions[bot]` never needs listing. The run gets its name, outcome, head commit and
link. Passed, skipped, neutral and cancelled checks don't reach it.

## 4. Let the run answer

`replies: github.reviewReplies` in step 1 lets a run answer what it hears. The run never posts on
GitHub: it writes one `.md` file per reply in a reply folder its brief names, the comment's
link on the first line, the reply below. The reply folder is under `.flow-state/data/harness-manager/`
in the run's checkout. When the turn ends, a draft is posted only when:

- the session is the operator's;
- its link names the task's own pull request, or one the operator linked in a message they typed;
- the comment is one GitHub lists on that pull request;
- its author is a trusted reviewer, or the operator linked the comment.

An inline review comment gets a reply under it. A conversation comment or a review's summary gets
a pull request comment that links it. The session says what was posted and why a draft wasn't.

A draft file that is a symlink, points outside the checkout, or is over 32 KB is skipped. A turn that only
answers on a pull request that has merged or closed posts nothing.

Replies post as the operator, and comments from the operator's account are not delivered to the
run. Where the coding agents have a [GitHub account of their own](../../concepts/coding-harnesses.md#whose-name-is-on-the-commits), pass its token as
`operatorGitHub({ agentToken })`: replies post from that account, its comments are dropped, and the operator's are heard. The checks above always use the operator's token.

## 5. Check it worked

Have a run open a pull request, then comment on it as a listed user. The comment shows in the
run's session. GitHub's "Recent Deliveries" tab shows the answer, `202` with
`status: "accepted"`. A comment from an unlisted account is accepted too, and reaches
no session.

- **401 `invalid_signature`:** the Secret on GitHub differs from `GITHUB_WEBHOOK_SECRET`.
- **503:** the server didn't record the delivery. Redeliver it from Recent Deliveries.

The [webhook receivers reference](../../reference/webhooks.md#service-routes) has every response.
