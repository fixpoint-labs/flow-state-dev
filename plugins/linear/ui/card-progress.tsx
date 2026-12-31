/** How a project, a cycle or a milestone stands (`data:linear:progress`). */
import type { WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import type { ProgressValue } from "./api";
import { Bar, Card, day, daysTo, Few, InLinear, IssueLine, StatusMark, TYPES, useAgain } from "./cards";
import { Markdown } from "./markdown";

const BAR = ["completed", "started", "unstarted", "backlog", "triage"];
const HEALTH: Record<string, string> = { onTrack: "On track", atRisk: "At risk", offTrack: "Off track" };

export default function ProgressCard({ item }: WorkstationCardProps<ProgressValue>) {
  const { now, button, problem, read } = useAgain(item.value, "progress", { type: item.value.type, id: item.value.id });
  const left = now.end === null ? undefined : daysTo(now.end);
  const health = now.health === null ? undefined : (HEALTH[now.health] ?? now.health);
  const statuses = [...now.statuses].sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || b.count - a.count);
  const about = [
    now.status,
    now.lead === null ? undefined : `led by ${now.lead}`,
    now.start !== null && now.end !== null ? `${day(now.start)} to ${day(now.end)}` : now.end !== null ? `due ${day(now.end)}` : now.start !== null ? `since ${day(now.start)}` : undefined,
    left === undefined || now.done === now.total ? undefined : left < 0 ? `${-left} ${left === -1 ? "day" : "days"} late` : left === 0 ? "ends today" : `${left} ${left === 1 ? "day" : "days"} left`,
  ].filter(Boolean);
  const words = `${now.done} of ${now.total} done`;
  return (
    <Card
      title={<InLinear url={now.url}>{now.name}</InLinear>}
      tools={
        <>
          {health === undefined ? null : (
            <span className="lin-health" data-bad={health !== "On track"}>
              {health}
            </span>
          )}
          {button}
        </>
      }
      foot={`${read}${now.more ? ". Counted over the first 1,000 issues" : ""}${now.dropped === 0 ? "" : `. ${now.dropped} canceled or duplicate, not in the total`}`}
    >
      {problem}
      {about.length === 0 ? null : <p className="lin-soft">{about.join(" · ")}</p>}
      <div className="lin-stand">
        <p>
          <b>{words}</b>
          {now.total === 0 ? null : <span className="lin-soft"> {Math.floor((now.done / now.total) * 100)}%</span>}
        </p>
        <Bar label={words} parts={BAR.map((type) => ({ type, count: statuses.filter((one) => one.type === type).reduce((sum, one) => sum + one.count, 0) }))} />
        <ul className="lin-legend">
          {statuses.map((one) => (
            <li key={one.status}>
              <StatusMark type={one.type} /> {one.status} <b>{one.count}</b>
            </li>
          ))}
        </ul>
      </div>
      {now.looks.length === 0 ? null : (
        <section>
          <h4>
            Worth a look<span>{now.looks.length + now.moreLooks}</span>
          </h4>
          <Few items={now.looks} most={4}>
            {(row) => <IssueLine key={row.id} row={row} note={row.why} />}
          </Few>
        </section>
      )}
      {now.people.length < 2 ? null : (
        <section>
          <h4>Open issues by person</h4>
          <ul className="lin-people">
            {now.people.slice(0, 8).map((one) => (
              <li key={one.name}>
                <span>{one.name === "" ? "Nobody" : one.name}</span>
                <i style={{ width: `${(one.count / now.people[0]!.count) * 100}%` }} />
                <b>{one.count}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {now.milestones.length === 0 ? null : (
        <section>
          <h4>Milestones</h4>
          <ul className="lin-lines">
            {now.milestones.map((one) => (
              <li key={one.name} className="lin-plain lin-pull">
                {one.name}
                <span>
                  {one.due === null ? "" : `${day(one.due)} · `}
                  {Math.floor(one.done * 100)}%
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {now.update === null ? null : (
        <section>
          <h4>
            Latest update<span>{[now.update.by, now.update.at === null ? undefined : day(now.update.at)].filter(Boolean).join(", ")}</span>
          </h4>
          <div className="lin-says">
            <Markdown text={now.update.text} />
          </div>
        </section>
      )}
    </Card>
  );
}
