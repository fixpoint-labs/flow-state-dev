/**
 * `@flow-state-dev/github`: GitHub for an app built on workforce.
 *
 * `github({ provider })` is the kit: list it beside `workforce(…)` and `workItems()`, and GitHub's events
 * reach the conversations that follow them, by webhook or by poll, and each pull request a task
 * records has one work item. Beside it are the values an app hands to
 * the other kits: a provider (`operatorGitHub`, `githubSubscriptionProvider`), the trusted
 * reviewers who may steer a coding run (`githubTrustedReviewers`), and the follower a coding run's
 * pull request is followed through (`followPullRequest`).
 */
export { github, type GitHubConfig } from "./kit";
export { normalizeGitHubEvent, type GitHubEventInput, type GitHubNormalizeOptions } from "./normalize";
export {
  githubSubscriptionProvider,
  type GitHubSubscriptionProvider,
  type GitHubSubscriptionProviderOptions
} from "./provider";
export { checkGitHubToken, operatorGitHub, operatorGitHubToken, readOperatorGitHubToken, type GhRunner, type OperatorGitHub, type OperatorGitHubOptions, type OperatorGitHubTokenRead } from "./operator";
export {
  type ReviewReplies,
  type ReviewReplyDraft,
  type ReviewReplyOutcome,
  type ReviewReplyPullRequest,
  type ReviewReplyTask
} from "./review-replies";
export { pullRequestDiffSchema, pullRequestReviewSchema, type PullRequestDiff, type PullRequestReview } from "./pull-request-review";
export { githubRequest, type GitHubRequest } from "./request";
export { githubServiceFlow, type GitHubServiceFlowOptions } from "./service-flow";
export { followPullRequest, type FollowPullRequestOptions } from "./follow-pull-request";
export {
  githubTrustedReviewers,
  githubTrustedReviewersScreen,
  type GitHubTrustedReviewers,
  type GitHubTrustedReviewersOptions,
  type GitHubTrustedReviewersScreenOptions
} from "./trusted-reviewers";
export { GITHUB_REVIEWERS_DOC, githubLoginsListed, githubReviewersDocument } from "./reviewers-document";
