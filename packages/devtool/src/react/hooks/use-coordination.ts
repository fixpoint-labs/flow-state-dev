// FIX-3474.
/**
 * The reads behind the Coordination tab: every session this one started, each
 * one's requests, and the user's message log when the flow lets a browser read
 * it.
 *
 * Mounted only while the tab is open, because it costs a read per started
 * session. It reads on open, when `moved` changes (the session's requests moved
 * on, or the panel read its started sessions again), and when asked. It is not
 * live: `readAt` says how old it is.
 *
 * Whatever couldn't be read is named in `problems` and never shown as nothing.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChildSessionSummary, Client, SessionRequestSummary } from "@flow-state-dev/client";
import { useDevTool } from "../context/devtool-context";
import type { ChildRead, CoordinationRequest } from "../lib/coordination";
import { MESSAGE_LOG_PATTERN, readMessageLogEntry, type MessageLogEntry } from "../lib/coordination-records";
import { describeReadError } from "../lib/instance-ownership";
import { readableCollectionRef, readEveryPage } from "../lib/inventory";
import { useWorkspaceFence } from "./use-workspace-fence";

/** How many started sessions are read at once. */
const READS_AT_ONCE = 6;

export type CoordinationReads = {
  children: readonly ChildRead[];
  /** Every started session was listed, and every one's requests were read. */
  childrenComplete: boolean;
  /** `null` when the flow doesn't expose the message log, or it couldn't be read. */
  messages: readonly MessageLogEntry[] | null;
  /** What couldn't be read, one sentence each. */
  problems: readonly string[];
  readAt: number;
};

/** A request summary as the coordination model takes it. */
function toCoordinationRequest(request: SessionRequestSummary): CoordinationRequest {
  const endedAt = request.completedAtMs ?? request.failedAtMs;
  return {
    id: request.id,
    action: request.actionName,
    status: request.status,
    startedAt: request.startedAtMs ?? request.createdAt,
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(request.source === undefined ? {} : { source: request.source }),
    metadata: request.metadata,
  };
}

/**
 * List every session this one started, past the listing's page size.
 *
 * No `limit`: a host may cap it below any size chosen here, and the route
 * refuses one over its cap. The listing is newest first, so a session started
 * between two pages repeats one rather than hiding one; repeats are dropped.
 */
async function listEveryChild(
  client: Pick<Client, "sessions">,
  sessionId: string,
  stillWanted: () => boolean,
): Promise<{ children: ChildSessionSummary[]; problem?: string }> {
  const children = new Map<string, ChildSessionSummary>();
  let offset = 0;
  try {
    while (stillWanted()) {
      const page = await client.sessions.children(sessionId, offset === 0 ? undefined : { offset });
      if (page.length === 0) break;
      for (const child of page) children.set(child.id, child);
      offset += page.length;
    }
    return { children: [...children.values()] };
  } catch (error) {
    const why = describeReadError(error, "the read failed");
    return {
      children: [...children.values()],
      problem:
        children.size === 0
          ? `The sessions this one started couldn't be read: ${why}`
          : `Only the newest ${children.size} sessions this one started could be read: ${why}`,
    };
  }
}

async function readMessageLog(
  client: Pick<Client, "resources">,
  sessionId: string,
  stillWanted: () => boolean,
): Promise<{ messages: MessageLogEntry[] | null; problem?: string }> {
  try {
    const ref = readableCollectionRef(await client.resources.getResourceManifest(sessionId), MESSAGE_LOG_PATTERN);
    if (ref === undefined) return { messages: null };
    const read = await readEveryPage(client.resources, sessionId, ref, stillWanted);
    if (read.status === "loaded") return { messages: read.rows.flatMap((raw) => readMessageLogEntry(raw) ?? []) };
    return { messages: null, problem: `The message log couldn't be read, so what arrived isn't known: ${read.message}` };
  } catch (error) {
    return {
      messages: null,
      problem: `The message log couldn't be looked up, so what arrived isn't known: ${describeReadError(error, "the read failed")}`,
    };
  }
}

export function useCoordination(
  sessionId: string,
  moved: { requests: string; runs: unknown },
): { reads: CoordinationReads | null; isLoading: boolean; progress: { read: number; of: number } | null; refresh: () => Promise<void> } {
  const { client } = useDevTool();
  const [reads, setReads] = useState<CoordinationReads | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<{ read: number; of: number } | null>(null);
  const [heldIdentity, setHeldIdentity] = useState<readonly unknown[] | null>(null);

  // FIX-1092: retires a read whose workspace, client or session was replaced,
  // and orders reads within one. What is returned is derived from the identity
  // it was read under, so a retired session's data is never rendered either.
  const fence = useWorkspaceFence([sessionId], () => {
    setReads(null);
    setIsLoading(false);
    setProgress(null);
    setHeldIdentity(null);
  });
  const holdsCurrent = heldIdentity !== null && fence.holds(heldIdentity);

  const read = useCallback(async () => {
    const stillCurrent = fence.begin();
    if (stillCurrent === null) return;
    setHeldIdentity(fence.identity);
    setIsLoading(true);
    try {
      const [listed, log] = await Promise.all([listEveryChild(client, sessionId, stillCurrent), readMessageLog(client, sessionId, stillCurrent)]);
      if (!stillCurrent()) return;

      const children: ChildRead[] = listed.children.map((session) => ({ session, requests: null }));
      let next = 0;
      let done = 0;
      let failed = 0;
      let why = "";
      setProgress({ read: 0, of: children.length });
      await Promise.all(
        Array.from({ length: Math.min(READS_AT_ONCE, children.length) }, async () => {
          while (next < children.length && stillCurrent()) {
            const at = next++;
            const { session } = children[at]!;
            try {
              const requests = await client.sessions.requests(session.id);
              children[at] = { session, requests: requests.map(toCoordinationRequest) };
            } catch (error) {
              failed += 1;
              why = describeReadError(error, "the read failed");
            }
            done += 1;
            if (stillCurrent()) setProgress({ read: done, of: children.length });
          }
        }),
      );
      if (!stillCurrent()) return;

      const problems = [listed.problem, log.problem].filter((problem): problem is string => problem !== undefined);
      if (failed > 0) {
        problems.push(`The requests of ${failed} of the ${children.length} sessions this one started couldn't be read: ${why}`);
      }
      setReads({
        children,
        childrenComplete: listed.problem === undefined && failed === 0,
        messages: log.messages,
        problems,
        readAt: Date.now(),
      });
    } finally {
      if (stillCurrent()) {
        setIsLoading(false);
        setProgress(null);
      }
    }
  }, [client, fence, sessionId]);

  // One read at a time. A session with many workers moves on faster than
  // it can be read, and each new read retires the one before, so none would land.
  // A change during a read asks for one more after it, however many there were.
  const flight = useRef<{ identity: readonly unknown[]; again: boolean } | null>(null);
  const latestRead = useRef(read);
  latestRead.current = read;
  const refresh = useCallback(async () => {
    if (!fence.isCurrent()) return;
    if (flight.current !== null && fence.holds(flight.current.identity)) {
      flight.current.again = true;
      return;
    }
    const mine = { identity: fence.identity, again: false };
    flight.current = mine;
    do {
      mine.again = false;
      await latestRead.current();
    } while (mine.again && flight.current === mine);
    if (flight.current === mine) flight.current = null;
  }, [fence]);

  // Read on open, and again when the session moves on.
  useEffect(() => {
    void refresh();
  }, [refresh, moved.requests, moved.runs]);

  return {
    reads: holdsCurrent ? reads : null,
    isLoading: holdsCurrent ? isLoading : true,
    progress: holdsCurrent ? progress : null,
    refresh,
  };
}
