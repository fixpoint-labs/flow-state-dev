/**
 * The host side of reactive workstreams: an outside event either opens a workstream (its type's
 * `opensOn` event, first time for that key) or goes to the one already open for that key. In the
 * lab the key → session map is in memory; a real host keeps it in a keyed resource.
 */
import type { Workstream } from "./define";
import type { WorkstreamView } from "./flow";

export class WorkstreamHost {
  private sessions = new Map<string, string>();

  constructor(
    private workstreams: readonly Workstream[],
    private project: string,
    private engine: { newSession(): Promise<string>; act(sessionId: string, action: string, input: unknown): Promise<WorkstreamView> }
  ) {}

  /** Deliver one event. Returns what each workstream it reached did. */
  async deliver(event: string, payload: Record<string, unknown>): Promise<{ key: string; sessionId: string; view: WorkstreamView }[]> {
    const out = [];
    for (const ws of this.workstreams) {
      if (!ws.opensOn) continue;
      const key = `${ws.name}:${ws.opensOn.key(payload)}`;
      let sessionId = this.sessions.get(key);
      if (sessionId) out.push({ key, sessionId, view: await this.engine.act(sessionId, "event", { kind: event }) });
      else if (event === ws.opensOn.event) {
        sessionId = await this.engine.newSession();
        this.sessions.set(key, sessionId);
        const { title, input } = ws.opensOn.open(payload);
        out.push({ key, sessionId, view: await this.engine.act(sessionId, "open", { workstream: ws.name, title, project: this.project, input }) });
      }
    }
    return out;
  }

  sessionFor(key: string): string | undefined {
    return this.sessions.get(key);
  }

  get open(): string[] {
    return [...this.sessions.keys()];
  }
}
