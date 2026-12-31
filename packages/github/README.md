# @flow-state-dev/github

GitHub for an app built on [`@flow-state-dev/workforce`](https://www.npmjs.com/package/@flow-state-dev/workforce). A conversation can follow a pull request, an issue or a repository, and hears each review, comment and check on it once, as a message.

```bash
pnpm add @flow-state-dev/github
```

List the kit beside `workforce(…)`, and hand both the same provider:

```ts
import { createFlowState } from "@flow-state-dev/engine";
import { github, operatorGitHub, readOperatorGitHubToken } from "@flow-state-dev/github";
import { workforce } from "@flow-state-dev/workforce/kit";

const provider = operatorGitHub({ operator: "user_1", token: (await readOperatorGitHubToken()).token });

export const state = createFlowState({
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" }, routines: { providers: [provider] } }),
    github({ provider, poll: true }),
  ],
});
```

`poll: true` reads GitHub on a timer, so the app needs no public address. For a deployed app, use `githubSubscriptionProvider`, mount the engine's webhook transport with `githubWebhookVerifier`, and point GitHub's webhook at `/<base>/github-service/webhooks/github`.

The package also has what an app hands its coding kit:

- `followPullRequest`: a coding run's session hears the pull request it opened.
- `githubTrustedReviewers`: the stored list of GitHub accounts whose reviews may steer a coding run.
