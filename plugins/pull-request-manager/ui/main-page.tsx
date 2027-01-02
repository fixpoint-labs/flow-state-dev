/** The plugin's page in the main area (`workstation.pages`). The address names the pull request that is open. */
import { type FormEvent, useState } from "react";
import { Button, Loading, Problem, SampleNote, Screen, Welcome, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { PAGE, useAct, useBoard, useFreshBoard, useNow, useOwnRepository } from "./api";
import { Lists, Overview, ReviewedList } from "./overview";
import { PullPage } from "./pull-page";
import { type Board, itemOf, type Place, placeIn } from "./rules";
import { SAMPLE_BOARD, sampleReviewed } from "./sample";
import "./pull-request-manager.css";

export default function MainPage({ item, openPage, openTask }: WorkstationLinks & { readonly item?: string }) {
  const read = useBoard(5_000);
  const now = useNow();
  const [sample, setSample] = useState(false);
  const [samplePlace, setSamplePlace] = useState<Place>(placeIn(undefined));
  const [choosing, setChoosing] = useState(false);
  const { act, busy, problem } = useAct();
  const board = read.value;
  useFreshBoard(sample ? undefined : board, now);
  const place = placeIn(item);
  const { n } = place;
  const go = (to: Place) => openPage(PAGE, itemOf(to));

  if (sample)
    return (
      <Screen accent="amber" className="prm-root prm-page">
        <SampleNote onRemove={() => (setSample(false), setSamplePlace(placeIn(undefined)))}>A made-up project. Open number 214 to see two models compared.</SampleNote>
        {samplePlace.n === undefined ? (
          <Listed board={SAMPLE_BOARD} now={now} reviewed={samplePlace.reviewed} go={setSamplePlace} />
        ) : (
          <PullPage key={itemOf(samplePlace)} n={samplePlace.n} fromReviewed={samplePlace.reviewed} board={SAMPLE_BOARD} now={now} onOpen={(to) => setSamplePlace({ ...samplePlace, n: to })} openTask={openTask} sample={sampleReviewed(samplePlace.n)} />
        )}
      </Screen>
    );
  const chosen = () => {
    setChoosing(false);
    read.refresh();
    void act("refresh").then(read.refresh);
  };
  return (
    <Screen accent="amber" className="prm-root prm-page">
      {read.failed === undefined ? null : <Problem onRetry={read.refresh}>{board === undefined ? `This didn’t load. ${read.failed}` : "This may be out of date. Workstation isn’t answering."}</Problem>}
      {board === undefined ? (
        read.failed === undefined ? <Loading label="Loading pull requests" /> : null
      ) : board.repository === null ? (
        <Welcome
          icon={<PluginIcon size={64} />}
          title="Which pull requests can you merge?"
          body={<Choose label="Show its pull requests" onDone={chosen} />}
          actions={
            <Button look="quiet" onClick={() => setSample(true)}>
              Show me a sample
            </Button>
          }
        >
          Every open pull request, yours and outside ones, with what each still needs. Have one or several models review one, and compare what they found.
        </Welcome>
      ) : (
        <>
          {n === undefined ? (
            <header className="prm-head">
              <h2>{board.repository}</h2>
              <Button onClick={() => void act("refresh").then(read.refresh)} disabled={busy || board.reading}>
                {busy || board.reading ? "Reading GitHub…" : "Refresh"}
              </Button>
              <Button look="quiet" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
                Change repository
              </Button>
            </header>
          ) : null}
          {choosing && n === undefined ? <Choose label="Use this repository" now={board.repository} onDone={chosen} onCancel={() => setChoosing(false)} /> : null}
          {board.trouble !== null ? <Problem>{board.trouble.said}</Problem> : problem === undefined ? null : <Problem>{problem}</Problem>}
          {n === undefined ? <Listed key={board.repository} board={board} now={now} reviewed={place.reviewed} go={go} /> : <PullPage key={`${board.repository} ${item}`} n={n} fromReviewed={place.reviewed} board={board} now={now} onOpen={(to) => go({ ...place, n: to })} openTask={openTask} />}
        </>
      )}
    </Screen>
  );
}

function Listed({ board, now, reviewed, go }: { board: Board; now: number; reviewed: boolean; go: (to: Place) => void }) {
  const open = (n: number) => go({ n, reviewed });
  return (
    <>
      {board.at === null ? null : <Lists board={board} reviewed={reviewed} onChoose={(to) => go({ n: undefined, reviewed: to })} />}
      {reviewed ? <ReviewedList board={board} now={now} onOpen={open} /> : <Overview board={board} now={now} onOpen={open} />}
    </>
  );
}

/** Which repository to read: the one the team works in, unless the user says another. */
function Choose({ label, now, onDone, onCancel }: { label: string; now?: string; onDone: () => void; onCancel?: () => void }) {
  const own = useOwnRepository();
  const [typed, setTyped] = useState<string>();
  const { act, busy, problem } = useAct();
  const value = typed ?? now ?? own ?? "";
  const send = (event: FormEvent) => {
    event.preventDefault();
    void act("choose", { repository: value }).then((ok) => ok && onDone());
  };
  return (
    <form className="prm-choose" onSubmit={send}>
      <label>
        GitHub repository
        <input className="wsp-field" value={value} placeholder={own === undefined ? "Looking for your project’s…" : "owner/name"} autoComplete="off" spellCheck={false} maxLength={300} onChange={(event) => setTyped(event.target.value)} />
      </label>
      <p className="prm-quiet">Read with the GitHub sign-in this Workstation already has. Reading writes nothing there. Only <strong>Fix this</strong> does, when you press it.</p>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="prm-buttons">
        <Button type="submit" look="primary" disabled={busy || value.trim() === ""}>
          {busy ? "Looking…" : label}
        </Button>
        {onCancel === undefined ? null : (
          <Button look="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
