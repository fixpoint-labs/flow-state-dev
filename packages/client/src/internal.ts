/**
 * The pieces `sessionFeed` is built from, for `@flow-state-dev/react`'s
 * `useSession` and task-board panels, which join their own sources; and the
 * client's retry `backoffDelay`, for the framework's own poll loops. Not a
 * public API: an app follows a session with `sessionFeed`, the one public way,
 * and waits on a request with its handle's `wait()` or `result()`.
 *
 * @internal
 */
export { backoffDelay } from "./internal/backoff";
export { saysNothing } from "./internal/kept";
export { followSession, type FollowSessionOptions, type SessionFollow } from "./session-client/follow-session";
export { mayReplaceItem, readSessionHistory, type ReadSessionHistoryOptions } from "./session-client/session-history";
export { liveRead } from "./live/live-read";
export { followEveryPage } from "./resource-client/read-every-page";
export { lastSessionFeed } from "./session-client/session-feed";
export { lastViewAnswer, viewWatchIdentity, watchView, type ViewWatchClient, type ViewWatcher, type ViewWatchStop, type WatchViewOptions } from "./view/view";
export { storageRootsOf } from "./live/paths";
