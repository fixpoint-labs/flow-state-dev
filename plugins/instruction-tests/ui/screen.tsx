/** Everything the plugin shows: the first time a sample, then a teammate's page, a request or a result. */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, SampleNote, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import { type Actions, type Done, type Draft, draftKey, readDraft, type ReplyRef, replyRef, type Teammate, useActions, useDraft, useKeptRecord, useLiveVersion, useModels, useTeam, useUser, writeDraft } from "./api";
import { Home } from "./home";
import { PluginIcon } from "./icon";
import { RequestForm } from "./request";
import { Change, Result, Tests } from "./result";
import { type Call, change, countsOf, headline, type Kept, ownOf, type Run, type Saved } from "./rules";
import { SAMPLE } from "./sample";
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
  const { item, onOpen, team, kept, toTop } = given;
  const user = useUser();
  // Kept for the next visit, but each window has its own: another one mustn't switch the teammate here.
  const remembered = `instruction-tests.teammate.${user}`;
  const [last, setHere] = useState(() => readDraft<string>(remembered));
  const setLast = useCallback(
    (id: string) => {
      setHere(id);
      writeDraft(remembered, id);
    },
    [remembered],
  );
  const open = placeOf(item, kept);
  // What is open says whose it is. Otherwise the one last looked at, or one with something kept.
  const owner = open.at === "result" ? kept.runs.find((one) => one.id === open.id)?.worker : open.at === "request" ? (open.saved?.worker ?? open.from?.worker) : undefined;
  const here = owner === undefined || team.some((one) => one.id === owner);
  // A request of a teammate who left can't be saved for another.
  const place: Place = open.at === "request" && !here ? { at: "home" } : open;
  const picked = owner ?? last ?? kept.runs[0]?.worker ?? kept.saved[0]?.worker;
  const teammate = team.find((one) => one.id === picked) ?? team.find((one) => one.id === "teammates.writer") ?? team[0]!;
  // So going back from it lands on its teammate.
  useEffect(() => {
    if (owner !== undefined && here && owner !== last) setLast(owner);
  }, [owner, here, last, setLast]);
  const fresh = kept.saved.length === 0 && kept.runs.length === 0;
  const been = useRef({ item, fresh });
  // What is opened starts at its top, not where the last was scrolled to. Coming back, or once the first request
  // is in, what was pressed is gone, so the keyboard goes to the page's first field.
  useEffect(() => {
    const before = been.current;
    been.current = { item, fresh };
    if (item === undefined && (before.item !== undefined || before.fresh !== fresh)) document.getElementById("it-teammate")?.focus();
    toTop();
  }, [item, fresh, toTop]);
  const picker = <Picker team={team} teammate={teammate} onPick={setLast} />;
  if (place.at === "home" && fresh) return <First onStart={() => onOpen(NEW)} picker={picker} />;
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
  const key = draftKey(user, teammate.id);
  const [draft] = useDraft<Draft>(key);
  /** Whether `written` is the change `run` tested. */
  const tests = (run: Run, written: Draft) => written.words === ownOf(run.changed, run.fixed) && (written.model ?? run.now.model) === run.changed.model;
  /** Once a tested change is applied, turned down or put back, it is no longer half-written work. Another one still is. */
  const over = async (run: Run, made: Done): Done => {
    const why = await made;
    const written = readDraft<Draft>(key);
    if (why === undefined && written !== undefined && run.worker === teammate.id && tests(run, written)) writeDraft(key, undefined);
    return why;
  };
  // Its base is what the teammate had then, so the editor says when that was changed since.
  const editAgain = (run: Run) => {
    writeDraft<Draft>(key, { words: ownOf(run.changed, run.fixed), model: run.now.model === run.changed.model ? undefined : run.changed.model, base: ownOf(run.now, run.fixed) });
    home();
  };
  const putAway: Actions = { ...actions, drop: (run) => over(run, actions.drop(run)), put: (run, how) => over(run, actions.put(run, how)) };
  if (place.at === "request") return <RequestForm key={item} teammate={teammate} saved={place.saved} from={place.from} actions={actions} onClose={home} />;
  if (place.at === "result") return <Result key={place.id} id={place.id} worker={teammate.id} live={live} actions={putAway} toTop={toTop} onClose={home} onEdit={editAgain} writing={(run) => draft !== undefined && !tests(run, draft)} />;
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
      <select id="it-teammate" className="wsp-field" value={teammate.id} onChange={(event) => onPick(event.target.value)}>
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
        icon={<PluginIcon size={44} />}
        title="Test a change to a teammate's instructions"
        body={
          <>
            {picker}
            <Button look="primary" onClick={onStart}>
              Add your first request
            </Button>
          </>
        }
        actions={<p className="it-dim">Or press “Save as test” under any reply you got.</p>}
      >
        Save requests you often make. Before a change goes live, see each one answered with the old and the new instructions, and what got better or worse.
      </Welcome>
      {hidden === true ? null : (
        <section className="it-sample" aria-label="Sample result">
          <SampleNote onRemove={() => setHidden(true)}>A support teammate was told to be warmer. One answer got too long.</SampleNote>
          <h3>{headline(countsOf(run))}</h3>
          <Change run={run} />
          <Tests run={run} onCall={call} sample />
        </section>
      )}
    </>
  );
}
