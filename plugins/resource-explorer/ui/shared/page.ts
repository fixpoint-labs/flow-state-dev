/** What both screens share with the page: its connection, plain words for an error, and the links it hands over. */
import { createClient, type Client } from "@flow-state-dev/client";
import { useFlowContext } from "@flow-state-dev/react";

let held: { client: Client; from: readonly unknown[] } | undefined;
/** The page's own connection: its user, address and fetcher. One for every part drawn: live reads are shared by client, so a client each would mean a poll each. */
export function usePageClient(): Client {
  const { userId, baseUrl, apiPath, fetcher } = useFlowContext();
  const from = [userId, baseUrl, apiPath, fetcher];
  if (held === undefined || from.some((part, at) => part !== held!.from[at])) held = { client: createClient({ userId: userId!, baseUrl: baseUrl ?? "", apiPath, fetcher }), from };
  return held.client;
}

/** What Chrome, Firefox and Safari say when a request can't reach its server. */
const UNREACHABLE = /^(Failed to fetch|NetworkError when attempting|Load failed)/;
/** A thrown value in words. */
export function errorText(error: unknown): string {
  const text = error instanceof Error && error.message !== "" ? error.message : String(error);
  return UNREACHABLE.test(text) ? "Workstation isn't answering. Try again in a moment." : text;
}

/** What Workstation hands every page, sheet, panel tab, content tab, reply button and card to open other things with. `item` is one short id. */
export type Links = {
  readonly openPage: (key: string, item?: string) => void;
  readonly openTeammate: (workerId: string) => void;
  readonly openTask: (task: { sessionId: string; taskId: string }) => void;
  readonly openSheet: (key: string, item?: string) => void;
};
