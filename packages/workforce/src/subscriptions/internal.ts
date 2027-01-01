// FIX-2535.
/**
 * The subscription names workforce's `/internal` subpath carries: what other
 * FSD packages, goals and scripts share with workforce (a GitHub poll builds
 * on these), not an adopter's surface. Service-flow names are in
 * `../service-flows/internal`.
 */
// FIX-2536: polling's mechanics, for goals.
export { SUBSCRIPTION_POLLS_PATTERN } from "./keys";
// FIX-3482: what the GitHub package builds its follow and its reviewers' screen on.
export { installationPolling, pollingOn } from "./poll";
// FIX-3483: `subscriptionsOf` says whether a pull request's work item is already followed.
export { GITHUB_REVIEWERS_SCREEN, subscriptionsOf, type IndexEntry } from "./rows";
// FIX-3538: a review the app posts is put on record before it's posted, so the coding task hears it.
export { appReviewResources, appReviewsOf, claimAppReview, matchAppReview, type AppReview } from "./app-reviews";
