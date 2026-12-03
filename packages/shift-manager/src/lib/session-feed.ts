// FIX-3078.
/**
 * One session followed live, through the Lab's client: react's
 * `useSessionFeed` with the page's client filled in.
 *
 * A conversation, the composer under it, a task's Session and Inbox's detail
 * can all show one session at once. The client shares one live follow per
 * session across every hook given the same client, so two panes on a session
 * cost one follow, and `retry` starts it over for every pane that shows it.
 *
 * A module of its own so a goal page can swap the feed in one place.
 */
import { useSessionFeed, type UseSessionFeedResult } from "@flow-state-dev/react";
import { useLab } from "./lab-data";

/** Follow `sessionId` live; `null` follows nothing and returns `undefined`, as it does until the history read lands. */
export function useLabSessionFeed(sessionId: string | null | undefined): UseSessionFeedResult | undefined {
  const { client } = useLab();
  return useSessionFeed(sessionId, { client });
}
