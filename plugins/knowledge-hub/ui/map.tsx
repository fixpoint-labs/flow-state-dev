/** The map: the topics the hub covers, the notes in each, and how they hang together. Drawn, and below that as a list. */
import { type ReactNode, useMemo, useState } from "react";
import { Announce, Button, errorText, Loading, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { ago, useChart, useDraw, useHubPage } from "./api";
import { bent, laidOut, WIDE } from "./layout";
import { Heads } from "./note";
import { around, type Head, type Link, many, oneLine } from "./rules";

export function MapView({ refresh }: { refresh: () => void }) {
  const { value: chart, failed, refresh: again } = useChart();
  const { hub, act, busy, go, tell } = useHubPage();
  const draw = useDraw();
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<string>();
  const notes = useMemo(() => new Map(hub.notes.map((one) => [one.id, one])), [hub.notes]);
  const groups = useMemo(() => {
    const topics = (chart?.topics ?? []).map((one) => ({ id: one.id, name: one.name, notes: one.notes.flatMap((id) => notes.get(id) ?? []) }));
    const placed = new Set(topics.flatMap((one) => one.notes.map((note) => note.id)));
    const rest = hub.notes.filter((one) => !placed.has(one.id));
    return [...topics, ...(rest.length === 0 ? [] : [{ id: "", name: topics.length === 0 ? "Your notes" : "Not placed yet", notes: rest }])].filter((one) => one.notes.length > 0).sort((a, b) => Number(a.id === "") - Number(b.id === "") || b.notes.length - a.notes.length);
  }, [chart, notes, hub.notes]);
  if (chart === undefined) return failed === undefined ? <Loading label="Loading the map" /> : <Problem onRetry={again}>The map didn’t load.</Problem>;
  const drawing = hub.drawing || starting;
  const start = async () => {
    setStarting(true);
    tell("");
    try {
      const refused = await draw();
      if (refused !== undefined) tell(refused);
    } catch (error) {
      tell(errorText(error));
    } finally {
      refresh();
      again();
      setStarting(false);
    }
  };
  const open = picked === undefined ? undefined : notes.get(picked);
  const real = hub.notes.filter((one) => !one.sample).length;
  return (
    <>
      <section className="kh-filing" aria-label="The map">
        <div>
          <strong>{hub.notes.length === 0 ? "No notes to draw yet" : `${many(hub.notes.length, "note")} in ${many(groups.filter((one) => one.id !== "").length, "topic")}`}</strong>
          <p>
            {drawing ? "The Librarian is placing your notes. You can leave this page." : chart.trouble !== "" ? <span className="kh-trouble">{chart.trouble}</span> : hub.desk.auto === "off" ? "Drawn when you ask. Turn on filing in the inbox to have it done once a day." : "The Librarian places new and changed notes once a day."}
            {chart.at === 0 ? null : <span className="kh-quiet"> Last done {ago(chart.at)}.</span>}
          </p>
        </div>
        <Button disabled={drawing || real === 0} onClick={() => void start()}>
          {drawing ? "Updating" : "Update now"}
        </Button>
      </section>
      <Announce>{drawing ? "Updating the map" : ""}</Announce>
      <Twins
        twins={chart.twins.filter((one) => notes.has(one.a) && notes.has(one.b))}
        notes={notes}
        busy={busy}
        onJoin={(one) => void act("edit", { do: "mergeNote", id: one.b, into: one.a }).then(again)}
        onApart={(one) => void act("edit", { do: "keepApart", id: one.a, other: one.b }).then(again)}
      />
      {hub.notes.length === 0 ? null : (
        <>
          <Drawing groups={groups} notes={hub.notes} links={chart.links} picked={open?.id} onPick={setPicked} />
          {open === undefined ? (
            <p className="kh-quiet">Press a note to see what it leads to.</p>
          ) : (
            <section className="kh-picked" aria-label={open.title}>
              <header>
                <strong>{open.title}</strong>
                <Button onClick={() => go(open.id)}>Open note</Button>
              </header>
              {open.about === "" ? null : <p>{open.about}</p>}
              <Heads notes={around(open.id, hub.notes, chart.links).map(({ id, why }) => ({ ...notes.get(id)!, why }))} />
            </section>
          )}
          <div className="kh-topics">
            {groups.map((group) => (
              <section key={group.id} aria-label={group.name}>
                <h3>{group.name}</h3>
                <ul>
                  {group.notes.map((one) => (
                    <li key={one.id}>
                      <button type="button" className="kh-link" title={one.about || undefined} onClick={() => go(one.id)}>
                        {one.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function Twins({ twins, notes, busy, onJoin, onApart }: { twins: readonly Link[]; notes: ReadonlyMap<string, Head>; busy: boolean; onJoin: (one: Link) => void; onApart: (one: Link) => void }): ReactNode {
  if (twins.length === 0) return null;
  return (
    <section aria-label="One note or two?">
      <h3>One note or two?</h3>
      <ul className="kh-captures">
        {twins.map((one) => (
          <li key={`${one.a} ${one.b}`} className="kh-capture">
            <strong>
              {notes.get(one.a)!.title} and {notes.get(one.b)!.title}
            </strong>
            <div className="kh-foot">
              <span className="kh-about">{one.why}</span>
              <span className="kh-acts">
                <Button disabled={busy} title={`The text of “${notes.get(one.b)!.title}” goes under “${notes.get(one.a)!.title}”`} onClick={() => onJoin(one)}>
                  Join them
                </Button>
                <Button look="quiet" disabled={busy} onClick={() => onApart(one)}>
                  Keep both
                </Button>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A picture of it. The list below holds the same for a screen reader and a keyboard, so neither is led through the dots. */
function Drawing({ groups, notes, links, picked, onPick }: { groups: readonly { id: string; name: string; notes: readonly Head[] }[]; notes: readonly Head[]; links: readonly Link[]; picked?: string; onPick: (id: string) => void }) {
  const { circles, dots, high } = useMemo(() => laidOut(groups.map((one) => ({ id: one.id, notes: one.notes.map((note) => note.id) }))), [groups]);
  const name = new Map(groups.map((one) => [one.id, one.name]));
  const lines = useMemo(() => notes.flatMap((one) => around(one.id, notes, links).filter(({ id }) => one.id < id).map(({ id }) => [one.id, id] as const)), [notes, links]);
  const beside = new Set(picked === undefined ? [] : lines.flatMap(([a, b]) => (a === picked ? [b] : b === picked ? [a] : [])));
  const lit = (id: string) => picked === undefined || id === picked || beside.has(id);
  return (
    <div className="kh-map" aria-hidden="true">
      <svg viewBox={`0 0 ${WIDE} ${high}`} data-picked={picked !== undefined || undefined} style={{ minWidth: WIDE * 0.75 }}>
        {circles.map((one) => (
          <g key={one.id}>
            <circle className="kh-topic" data-rest={one.id === "" || undefined} cx={one.x} cy={one.y} r={one.r} />
            <text className="kh-topic-name" x={one.x} y={one.y - one.r - 8}>
              {name.get(one.id)}
            </text>
          </g>
        ))}
        {lines.map(([a, b]) => {
          const [from, to] = [dots.get(a), dots.get(b)];
          return from === undefined || to === undefined ? null : <path key={`${a} ${b}`} d={bent(from, to)} data-lit={a === picked || b === picked || undefined} />;
        })}
        {notes.map((one) => {
          const at = dots.get(one.id);
          if (at === undefined) return null;
          return (
            <g key={one.id} className="kh-dot" data-lit={lit(one.id) || undefined} data-picked={one.id === picked || undefined} onClick={() => onPick(one.id)}>
              <title>{one.title}</title>
              <circle className="kh-hit" cx={at.x} cy={at.y} r={16} />
              <circle cx={at.x} cy={at.y} r={one.id === picked ? 8 : 6} />
              {at.named || one.id === picked || beside.has(one.id) ? (
                <text x={at.x} y={at.y + 20}>
                  {oneLine(one.title, 22)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
