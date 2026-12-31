/** What filing found to do. Nothing starts by itself: the user hands each piece to a teammate, or does it. */
import { useState } from "react";
import { Button, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { ago, useDraft, useHandOver, useHands, useHubPage } from "./api";
import { Folded } from "./capture";
import type { Work } from "./rules";

export function WorkList({ openTask, refresh }: { openTask: (task: { sessionId: string; taskId: string }) => void; refresh: () => void }) {
  const { hub } = useHubPage();
  const all = [...hub.desk.work].reverse();
  const open = all.filter((one) => one.state === "open" || one.state === "failed");
  const handed = all.filter((one) => one.state === "handed");
  const done = all.filter((one) => one.state === "done");
  if (all.length === 0) return <p className="kh-quiet">Nothing to do. When something you kept asks for work, filing puts it here, and you decide who does it.</p>;
  const list = (label: string, work: readonly Work[]) =>
    work.length === 0 ? null : (
      <section aria-label={label}>
        <h3>{label}</h3>
        <ul className="kh-captures">
          {work.map((one) => (
            <Piece key={one.id} work={one} openTask={openTask} refresh={refresh} />
          ))}
        </ul>
      </section>
    );
  return (
    <>
      {open.length === 0 ? <p className="kh-quiet">Nothing waits for you.</p> : list("For you to decide", open)}
      {list("With your team", handed)}
      {done.length === 0 ? null : (
        <details>
          <summary>Done ({done.length})</summary>
          {list("Done", done)}
        </details>
      )}
    </>
  );
}

function Piece({ work, openTask, refresh }: { work: Work; openTask: (task: { sessionId: string; taskId: string }) => void; refresh: () => void }) {
  const { hub, act, busy, tell } = useHubPage();
  const hands = useHands();
  const handOver = useHandOver();
  const [who, setWho, clear] = useDraft(`who.${work.id}`, work.who);
  const [handing, setHanding] = useState(false);
  const fits = hands?.some((one) => one.id === who) ? who : "";
  const name = hands?.find((one) => one.id === work.who)?.name ?? hub.team.find((one) => one.id === work.who)?.name ?? "a teammate";
  const hand = async () => {
    setHanding(true);
    tell("");
    try {
      await handOver(work, fits);
      clear();
    } catch (error) {
      tell(errorText(error));
    } finally {
      refresh();
      setHanding(false);
    }
  };
  const still = busy || handing;
  const waits = work.state === "open" || work.state === "failed";
  return (
    <li className="kh-capture">
      <strong>{work.title}</strong>
      {work.goal === work.title ? null : <Folded>{work.goal}</Folded>}
      <div className="kh-foot">
        <span className="kh-meta">
          {work.state === "failed" ? <span className="kh-trouble">{name} couldn’t finish it</span> : work.state === "handed" ? <span>With {name}</span> : null}
          <span>{ago(work.at)}</span>
          {work.task === null ? null : (
            <button type="button" className="kh-link" onClick={() => openTask(work.task!)}>
              Open task
            </button>
          )}
        </span>
        <span className="kh-acts">
          {!waits ? null : (
            <span className="kh-hand">
              <select className="wsp-field" aria-label={`Who does “${work.title}”`} value={fits} disabled={still || work.sample} onChange={(event) => setWho(event.target.value)}>
                <option value="">Choose a teammate</option>
                {hands?.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                    {one.id === work.who ? " (fits best)" : ""}
                  </option>
                ))}
              </select>
              <Button look={fits === "" ? undefined : "primary"} disabled={still || fits === "" || work.sample} onClick={() => void hand()}>
                {handing ? "Handing over" : "Hand over"}
              </Button>
            </span>
          )}
          {work.state === "done" ? (
            <Button look="quiet" disabled={still} onClick={() => void act("edit", { do: "setWork", id: work.id, state: "open" })}>
              Not done
            </Button>
          ) : (
            <Button look="quiet" disabled={still} onClick={() => void act("edit", { do: "setWork", id: work.id, state: "done" })}>
              Mark done
            </Button>
          )}
          <Button look="quiet" disabled={still} onClick={() => void act("edit", { do: "removeWork", id: work.id })}>
            Remove
          </Button>
        </span>
      </div>
    </li>
  );
}
