/** Everything the plugin shows, on its page or in its sheet: the first time a sample, then a teammate's page, a request or a result. */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Actions, type Done, type Draft, draftKey, type Live, type ReplyRef, replyRef, type Teammate, useActions, useDraft, useKeptRecord, useLiveVersion, useModels, useTeam, useUser } from "./api";
import { Home } from "./home";
import { RequestForm } from "./request";
import { Change, Result, Tests } from "./result";
import { type Call, change, countsOf, headline, type Kept, ownOf, type Run, type Saved } from "./rules";
import { SAMPLE } from "./sample";
import { Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import "./instruction-tests.css";

/** What is open: nothing for a teammate's page, or a request or a result by its id. */
type Place = { readonly at: "home" } | { readonly at: "request"; readonly saved?: Saved; readonly from?: ReplyRef } | { readonly at: "result"; readonly id: string };
const NEW = "new";
function placeOf(item: string | undefined, kept: Kept): Place {
  if (item === NEW) return { at: "request" };
  if (item?.startsWith("run-") === true) return { at: "result", id: item };
  const from = replyRef(item);
  const saved = kept.saved.find((one) => one.id === item || (from !== undefined && one.reply === from.reply));
  // A request that was removed opens its teammate instead.
  return saved !== undefined || from !== undefined ? { at: "request", saved, from } : { at: "home" };
}

/** `item` is what is open, and `onOpen` opens something else, or the teammate's page without one. */
export function Screen({ item, onOpen, toTop }: { item?: string; onOpen: (item?: string) => void; toTop: () => void }) {
  const { team, failed: noTeam, refresh: readTeam } = useTeam();
  const { kept, failed, refresh } = useKeptRecord();
  const { teamModel, models, failed: noModels, refresh: readModels } = useModels();
  const problem = failed ?? noTeam ?? noModels;
  const again = () => [refresh, readTeam, readModels].forEach((read) => read());
  return (
    <>
      {problem === undefined ? null : <Problem onRetry={again}>{problem}</Problem>}
      {team === undefined || kept === undefined || teamModel === undefined ? (
        problem === undefined ? <Loading /> : null
      ) : team.length === 0 ? (
        <p>None of your teammates answer from instructions a test can use.</p>
      ) : (
        <Desk {...{ item, onOpen, team, kept, teamModel, models, refresh, toTop }} />
      )}
    </>
  );
}

interface Given {
  readonly item?: string;
  readonly onOpen: (item?: string) => void;
  readonly team: readonly Teammate[];
  readonly kept: Kept;
  readonly teamModel: string;
  readonly models: readonly string[];
  readonly refresh: () => void;
  readonly toTop: () => void;
}
function Desk(given: Given) {
  const { item, onOpen, team, kept } = given;
  const user = useUser();
  const [last, setLast] = useDraft<string>(`instruction-tests.teammate.${user}`);
  const place = placeOf(item, kept);
  // What is open says whose it is. Otherwise the one last looked at, or one with something kept.
  const owner = place.at === "result" ? kept.runs.find((one) => one.id === place.id)?.worker : place.at === "request" ? (place.saved?.worker ?? place.from?.worker) : undefined;
  const picked = owner ?? last ?? kept.runs[0]?.worker ?? kept.saved[0]?.worker;
  const teammate = team.find((one) => one.id === picked) ?? team.find((one) => one.id === "teammates.writer") ?? team[0]!;
  // So going back from it lands on its teammate.
  useEffect(() => {
    if (owner !== undefined && owner !== last) setLast(owner);
  }, [owner, last, setLast]);
  const picker = <Picker team={team} teammate={teammate} onPick={setLast} />;
  if (place.at === "home" && kept.saved.length === 0 && kept.runs.length === 0) return <First onStart={() => onOpen(NEW)} picker={picker} />;
  return <Page key={teammate.id} {...given} teammate={teammate} place={place} picker={picker} user={user} />;
}

function Page({ item, onOpen, teammate, kept, teamModel, models, place, picker, refresh, toTop, user }: Given & { teammate: Teammate; place: Place; picker: ReactNode; user: string }) {
  const home = () => onOpen();
  const { live, failed, refresh: readLive } = useLiveVersion(teammate, teamModel);
  const done = useCallback(() => {
    refresh();
    readLive();
  }, [refresh, readLive]);
  const actions = useActions(done);
  const [, setDraft] = useDraft<Draft>(draftKey(user, teammate.id));
  const been = useRef(item);
  // A place's screen starts at its top, not where the last one was scrolled to, and the keyboard with it.
  useEffect(() => {
    if (been.current !== item && item === undefined) document.getElementById("it-teammate")?.focus();
    been.current = item;
    toTop();
  }, [item, toTop]);
  /** Once a tested change is applied, dropped or put back, it is no longer half-written work. */
  const over = async (made: Done): Done => {
    const why = await made;
    if (why === undefined) setDraft(undefined);
    return why;
  };
  const editAgain = (run: Run, now: Live | undefined) => {
    setDraft({ words: ownOf(run.changed, run.fixed), model: run.changed.model, base: ownOf(now?.version ?? run.now, run.fixed) });
    home();
  };
  const putAway: Actions = { ...actions, drop: (id) => over(actions.drop(id)), put: (run, how) => over(actions.put(run, how)) };
  if (place.at === "request") return <RequestForm key={item} teammate={teammate} saved={place.saved} from={place.from} actions={actions} onClose={home} />;
  if (place.at === "result") return <Result key={place.id} id={place.id} live={live} actions={putAway} toTop={toTop} onClose={home} onEdit={(run) => editAgain(run, live)} />;
  return (
    <>
      {picker}
      <Home
        teammate={teammate}
        live={live}
        failed={failed}
        retry={readLive}
        models={models}
        kept={kept}
        actions={actions}
        onRequest={(saved) => onOpen(saved?.id ?? NEW)}
        onResult={onOpen}
      />
    </>
  );
}

function Picker({ team, teammate, onPick }: { team: readonly Teammate[]; teammate: Teammate; onPick: (id: string) => void }) {
  return (
    <div className="it-picker">
      <label htmlFor="it-teammate">Teammate</label>
      <select id="it-teammate" className="it-field" value={teammate.id} onChange={(event) => onPick(event.target.value)}>
        {team.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </select>
    </div>
  );
}

const HIDDEN = "instruction-tests.no-sample";
/** The first screen: what this does, one thing to do, and a result to look at. */
function First({ onStart, picker }: { onStart: () => void; picker: ReactNode }) {
  const [hidden, setHidden] = useDraft<boolean>(HIDDEN);
  const [run, setRun] = useState<Run>(SAMPLE);
  const call = (test: string, made: Call | null) => setRun((now) => change(now, { do: "call", test, call: made }, 0));
  return (
    <>
      <Welcome
        title="See what a change breaks before it goes live"
        body={picker}
        actions={
          <Button look="primary" onClick={onStart}>
            Add a request
          </Button>
        }
      >
        Save a few things you really ask a teammate. When you change its instructions, each is answered both ways, and you see what got better or worse.
      </Welcome>
      {hidden === true ? null : (
        <section className="it-sample" aria-label="Sample result">
          <SampleNote onRemove={() => setHidden(true)}>An invented teammate was told to be warmer.</SampleNote>
          <h3>{headline(countsOf(run))}</h3>
          <Change run={run} />
          <Tests run={run} onCall={call} sample />
        </section>
      )}
    </>
  );
}
