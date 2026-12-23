/** The sidebar row that opens your work, and says how much of it is yours to deal with (`teammates.sectionItems`). */
import { PresenceOf, useNow, useOffice } from "./api";
import { LEAD } from "./rules";
import { Launch } from "./shared/parts";
import { Listen, useWork } from "./work";

export default function LaunchEntry() {
  const office = useOffice(4_000);
  const { facts, setPresence } = office;
  const { jobs, isRead, sessions, hear } = useWork(office, useNow(4_000));
  const needs = facts?.waiting.reduce((sum, { holds }) => sum + holds.length, 0) ?? 0;
  const ready = jobs?.filter((job) => job.state !== "open" && !isRead(job)).length ?? 0;
  const under = jobs?.filter((job) => job.state === "open").length ?? 0;
  return (
    <>
      {facts === undefined ? null : <PresenceOf worker={LEAD} onChange={setPresence} />}
      {sessions.map(({ session, since }) => (
        <Listen key={session} session={session} since={since} hear={hear} />
      ))}
      <Launch name="My Work" line={needs > 0 ? (needs === 1 ? "1 thing needs you" : `${needs} things need you`) : ready > 0 ? `${ready} ready for you` : under > 0 ? `${under} under way` : "Nothing needs you"} />
    </>
  );
}
