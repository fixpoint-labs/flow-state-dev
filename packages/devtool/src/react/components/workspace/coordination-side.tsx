/**
 * The column beside the Coordination log: totals per worker until something is
 * picked, then that event, group or worker in full, with a way into the other
 * session.
 */
import type { Coordination, CoordinationEvent, CoordinationLane } from "../../lib/coordination";
import { SELF_LANE } from "../../lib/coordination";
import { totals } from "../../lib/coordination-layout";
import { clock, duration, phrase, readFrom, statusWord } from "../../lib/coordination-words";
import { cn, shortSessionId } from "../../lib/utils";
import { StatusSquare } from "./coordination-lanes";

export type OpenSession = (session: { id: string; flowId?: string }) => void;

const LABEL = "mb-2 font-fs-mono text-[10px] font-medium uppercase tracking-[.14em] text-fs-ink3";
const BUTTON =
  "min-h-8 border border-fs-ink px-2.5 font-fs-mono text-[11.5px] font-medium hover:bg-fs-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-blue/40";
const LINK = "text-fs-blue underline underline-offset-2 hover:text-fs-ink";

/** Totals per worker. */
export function WorkerTotals({ coordination, onPick }: { coordination: Coordination; onPick: (lane: string) => void }) {
  const events = coordination.bands.flatMap((band) => band.events);
  const workers = coordination.lanes.filter((lane) => lane.id !== SELF_LANE);
  return (
    <section>
      <h3 className={LABEL}>Between sessions</h3>
      {workers.length === 0 ? (
        <p className="text-fs-ink3">This session hasn't handed anything over or exchanged a message.</p>
      ) : (
        <>
          <table className="w-full font-fs-mono text-[11px]">
            <thead>
              <tr className="border-b border-fs-ink/20 text-right text-fs-ink4 [&>th]:py-1 [&>th]:font-medium">
                <th className="text-left">Worker</th>
                <th>Sent</th>
                <th>Back</th>
                <th>Out</th>
                <th>Failed</th>
              </tr>
            </thead>
            <tbody>
              {workers.map((lane) => {
                const sum = totals(events.filter((event) => event.lane === lane.id));
                return (
                  <tr key={lane.id} className="border-b border-fs-ink/12 text-right">
                    <td className="max-w-0 w-[45%] text-left">
                      <button type="button" title={lane.name} onClick={() => onPick(lane.id)} className="min-h-8 w-full truncate text-left text-fs-blue hover:text-fs-ink">
                        {lane.name}
                      </button>
                    </td>
                    <td>{sum.sent}</td>
                    <td>{sum.back}</td>
                    <td>{sum.out || "·"}</td>
                    <td className={cn(sum.failed > 0 && "text-fs-red")}>{sum.failed || "·"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 text-fs-ink3">Pick a worker to see only its part, or a line in the log to read it in full.</p>
        </>
      )}
    </section>
  );
}

/** One worker's sessions. */
export function WorkerDetail({
  lane,
  events,
  onOpenSession,
  onClose,
}: {
  lane: CoordinationLane;
  events: readonly CoordinationEvent[];
  onOpenSession: OpenSession;
  onClose: () => void;
}) {
  return (
    <section>
      <p className={LABEL}>Worker</p>
      <h3 className="mb-2 text-[15px] font-bold">
        {lane.name}, {lane.sessions.length} session{lane.sessions.length === 1 ? "" : "s"}
      </h3>
      <ul className="mb-3 font-fs-mono text-[11px]">
        {lane.sessions.map((id) => {
          const last = events.filter((event) => event.session?.id === id && event.kind === "handover").at(-1);
          const known = events.find((event) => event.session?.id === id)?.session;
          return (
            <li key={id} className="flex items-center justify-between gap-2 border-b border-fs-ink/12 py-1.5">
              <button type="button" title={`Open ${id}`} className={LINK} onClick={() => onOpenSession(known ?? { id })}>
                {shortSessionId(id)}
              </button>
              {last === undefined ? (
                <span className="text-fs-ink3">messages</span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-fs-ink3">
                  <StatusSquare status={last.status} />
                  {statusWord(last)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" className={BUTTON} onClick={onClose}>
        Show every worker
      </button>
    </section>
  );
}

const KIND: Record<CoordinationEvent["kind"], string> = {
  handover: "Hand-over",
  result: "Result",
  message: "Message",
  question: "Question",
  reply: "Reply",
};

/** One event in full, or a group of alike ones. */
export function EventDetail({
  event,
  group,
  coordination,
  requestId,
  onGo,
  onOpenSession,
  onClose,
}: {
  event: CoordinationEvent;
  group?: readonly CoordinationEvent[];
  coordination: Coordination;
  /** The band the event is in, or `null` when no request could be named for it. */
  requestId: string | null;
  onGo: (requestId: string) => void;
  onOpenSession: OpenSession;
  onClose: () => void;
}) {
  const self = coordination.lanes.find((lane) => lane.id === SELF_LANE)!.name;
  const band = coordination.bands.find((candidate) => (candidate.request?.id ?? null) === requestId);
  const facts: [string, React.ReactNode][] = [
    ["From", event.inbound ? event.lane : self],
    ["To", event.inbound ? self : event.lane],
    ["Request", band?.request == null ? "not recorded" : `#${band.number} ${band.request.action}`],
    [event.inbound ? "Landed" : "Sent", clock(event.at)],
  ];
  if (group !== undefined) {
    const running = group.filter((member) => member.status === "running").length;
    facts.push(["Status", [`${group.length - running} done`, running > 0 && `${running} running`].filter(Boolean).join(", ")]);
  } else {
    facts.push(["Status", statusWord(event)]);
    if (event.kind === "handover" && event.endedAt !== undefined) facts.push(["Ran for", duration(event.endedAt - event.at)]);
    if (event.session !== undefined) facts.push(["Session", event.session.id]);
    if (event.otherRequestId !== undefined) facts.push([event.kind === "handover" ? "Its request" : "Landed in", event.otherRequestId]);
    if (event.taskId !== undefined) facts.push(["Task", event.taskId]);
    if (event.messageId !== undefined) facts.push(["Message", event.messageId]);
    const back = event.backIn;
    if (back !== undefined && coordination.numberOf.has(back)) {
      facts.push([
        "Came back",
        <button key="back" type="button" className={LINK} onClick={() => onGo(back)}>
          in #{coordination.numberOf.get(back)}
        </button>,
      ]);
    }
  }
  return (
    <section>
      <p className={LABEL}>{group === undefined ? KIND[event.kind] : "Group"}</p>
      <h3 className="mb-2 text-[15px] font-bold">{phrase(event, group?.length)}</h3>
      {group === undefined && (
        <p className="mb-2.5 max-h-64 overflow-auto whitespace-pre-wrap border border-fs-ink/20 bg-fs-card px-2.5 py-2 [overflow-wrap:anywhere]">{event.text}</p>
      )}
      {group === undefined && event.reason !== undefined && (
        <p className={cn("mb-2.5 [overflow-wrap:anywhere]", event.status === "failed" || event.status === "refused" ? "text-fs-red" : "text-fs-ink2")}>
          {event.reason}
        </p>
      )}
      <dl className="mb-3 grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1.5 font-fs-mono text-[11px]">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-fs-ink4">{name}</dt>
            <dd className="[overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        {group === undefined && event.session !== undefined && (
          <button type="button" className={BUTTON} onClick={() => onOpenSession(event.session!)}>
            Open session
          </button>
        )}
        <button type="button" className={BUTTON} onClick={onClose}>
          Back to totals
        </button>
      </div>
      <p className="mt-3 border-t border-fs-ink/20 pt-2.5 text-xs text-fs-ink3">
        <b className="font-semibold">Where it is read from:</b> {readFrom(event)}
      </p>
    </section>
  );
}
