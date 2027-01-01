/** One brainstorm: the app as it is, its sets of ideas with the newest first, what is being built, and what was chosen. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Announce, Button, Problem, SampleNote, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { buildOf, coderName, type Held, left, over, type RoundState, roundState, type Standing, useBuilds, useCoders, useKept, useNow, useStudio, useTasks, useWorkforce } from "./api";
import { BuildMark, Builds } from "./builds";
import { CoderPicker, NoCoder } from "./coder";
import { EFFORT } from "./idea";
import { CopyPicture, Picture } from "./pictures";
import { type Brainstorm, current, drawing, type Idea, ideaOf, MOST, type Round } from "./rules";
import { since, time } from "./words";
import { SourcePicker } from "./source";
import { Try } from "./try";
import { Working } from "./working";

/** The user's own doing, so no alarm. */
const STOPPED = /stopped/;

export function BrainstormScreen({ held, toggle, onTalk, openPage, openTask, openTeammate }: { held: Held; toggle: ReactNode; onTalk: () => void } & Pick<WorkstationLinks, "openPage" | "openTask" | "openTeammate">) {
  const { one, busy, problem } = held;
  const studio = useStudio();
  const workforce = useWorkforce();
  const { coders, coder, choose } = useCoders();
  const [removing, setRemoving] = useState<string>();
  const [adding, setAdding] = useState(false);
  const open = drawing(one);
  const taskOf = useTasks();
  const builds = useBuilds(held);
  const remove = async () => {
    try {
      await studio("remove", { id: one.id });
      // It is about nothing now. Closed, not deleted: Workstation still finds it.
      if (one.chat !== null) await workforce.closeSession(one.chat).catch(() => undefined);
      openPage("ux-studio");
    } catch (error) {
      setRemoving(errorText(error));
    }
  };
  const building = useRef<HTMLElement>(null);
  const [built, setBuilt] = useState(0);
  // The list of builds is above the ideas, out of sight from where the button was.
  useEffect(() => {
    if (built > 0) building.current?.scrollIntoView({ block: "center" });
  }, [built]);
  // Back from an idea: to its card. Workstation moves the keyboard to the page first.
  useEffect(() => {
    const idea = left.idea;
    delete left.idea;
    if (idea === undefined) return;
    const timer = setTimeout(() => document.getElementById(`ux-${idea}`)?.focus(), 80);
    return () => clearTimeout(timer);
  }, []);
  const sets = [...one.rounds].reverse();
  const came = one.rounds.filter((round) => round.endedAt !== null).at(-1);
  return (
    <div className="ux-one">
      <header className="ux-head">
        <Button look="quiet" className="ux-back" onClick={() => openPage("ux-studio")}>
          ← All brainstorms
        </Button>
        <Name one={one} onName={held.rename} />
        {one.sample ? null : removing === undefined ? (
          <>
            {one.archived ? null : (
              <Button look="quiet" disabled={busy !== undefined} title="Put it away, with everything in it" onClick={() => void held.archive(true).then((done) => done && openPage("ux-studio"))}>
                Archive
              </Button>
            )}
            <Button look="quiet" onClick={() => setRemoving("")}>
              Delete
            </Button>
          </>
        ) : (
          <span className="ux-sure" role="group" aria-label="Delete this brainstorm?">
            <span>{removing === "" ? (open === undefined ? "Delete it with its pictures?" : "Delete it? The set being drawn is dropped.") : removing}</span>
            <Button
              look="danger"
              autoFocus
              onClick={() => {
                // The drawing would go on for nothing.
                const stopped = open === undefined ? Promise.resolve(true) : held.stopSet(open, taskOf?.(open.key));
                void stopped.then((done) => (done ? remove() : undefined));
              }}
            >
              Delete
            </Button>
            <Button look="quiet" onClick={() => setRemoving(undefined)}>
              Keep
            </Button>
          </span>
        )}
        {toggle}
      </header>
      {one.wish !== "" && one.wish !== one.title ? <p className="ux-wish ux-asked">{one.wish}</p> : null}
      {one.sample ? <SampleNote onRemove={() => void remove()}>A made-up hotel app, with two sets of ideas for it. The one in set 2 works, so you can try it.</SampleNote> : null}
      {one.archived ? (
        <div className="wsp-note">
          <span>This brainstorm is archived.</span>
          <Button disabled={busy !== undefined} onClick={() => void held.archive(false)}>
            Bring it back
          </Button>
        </div>
      ) : null}
      {problem === undefined ? null : (
        <Problem>
          {problem}{" "}
          <button type="button" className="ux-link" onClick={held.dismiss}>
            Hide
          </button>
        </Problem>
      )}
      <Announce>{open !== undefined ? "Ideas are being drawn." : came === undefined ? "" : came.failed !== null ? "The last set didn't come." : `Set ${came.n} is here, with ${came.ideas.length === 1 ? "1 idea" : `${came.ideas.length} ideas`}.`}</Announce>

      <section aria-label="The app now">
        <h3>The app now</h3>
        {one.screens.some((screen) => screen.fresh) ? <p className="ux-soft">This screen doesn't exist yet. The ideas follow your project's own look. Add a picture of the app if they need more to go by.</p> : null}
        <ul className="ux-now">
          {current(one).filter((screen) => !screen.fresh).map((screen) => (
            <li key={screen.id}>
              <Picture brainstorm={one.id} of={screen.id} alt={`${screen.label}, as it is now`} size={screen.size} top />
              <span className="ux-now-words">
                <span title={screen.url ?? undefined}>{screen.label}</span>
                <span className="ux-soft">{time(screen.at)}</span>
                {screen.url === null || one.sample ? null : (
                <button type="button" className="ux-link" disabled={busy !== undefined || one.screens.length >= MOST.screens} onClick={() => void held.addPictures({ from: "app", address: screen.url!, size: screen.size })}>
                  {busy === "pictures" ? "Taking…" : "Take it again"}
                </button>
              )}
                <CopyPicture brainstorm={one.id} of={screen.id} name={`${screen.label}, as it is now`}>
                  Copy picture
                </CopyPicture>
              </span>
            </li>
          ))}
          {one.sample || one.screens.length >= MOST.screens || adding ? null : (
            <li>
              <Button onClick={() => setAdding(true)}>Add a picture</Button>
            </li>
          )}
        </ul>
        {adding ? <AddPictures held={held} onDone={() => setAdding(false)} /> : null}
      </section>

      {one.sample ? null : (
        <>
          {coders?.length === 0 ? <NoCoder /> : null}
          {open === undefined ? <NextSet held={held} onTalk={onTalk} coders={coders} coder={coder} onChoose={choose} /> : null}
        </>
      )}
      {one.builds.length === 0 ? null : (
        <section ref={building} aria-label="Builds">
          <Builds held={held} builds={builds} coders={coders} openPage={openPage} openTask={openTask} openTeammate={openTeammate} />
        </section>
      )}
      {sets.map((round) => (
        <section key={round.key} id={`ux-${round.key}`} className="ux-set" aria-label={`Set ${round.n}`}>
          <header>
            <h3>{one.rounds.length === 1 ? "Ideas" : `Set ${round.n}`}</h3>
            <span className="ux-soft">{one.sample ? "" : time(round.endedAt ?? round.at)}</span>
          </header>
          <Wanted one={one} round={round} />
          {round.endedAt === null ? (
            <Drawing held={held} round={round} coders={coders} coder={coder?.id} openTask={openTask} />
          ) : round.failed !== null ? (
            round === one.rounds.at(-1) && !STOPPED.test(round.failed) ? <Problem>{round.failed}</Problem> : <p className="ux-soft">{round.failed}</p>
          ) : (
            <ul className="ux-ideas">
              {round.ideas.map((idea) => (
                <IdeaCard key={idea.id} held={held} idea={idea} standing={buildOf(builds, idea.id)} openTask={openTask} onOpen={() => openPage("ux-studio", `${one.id}.${idea.id}`)} />
              ))}
            </ul>
          )}
        </section>
      ))}
      {one.chosen.length === 0 || one.sample ? null : <Chosen held={held} coders={coders} coder={coder} onChoose={choose} onBuilt={() => setBuilt((now) => now + 1)} />}
    </div>
  );
}

/** The brainstorm's name, which a press turns into a field. */
function Name({ one, onName }: { one: Brainstorm; onName: (title: string) => Promise<boolean> }) {
  const [text, setText] = useState<string>();
  if (one.sample) return <h2>{one.title}</h2>;
  if (text === undefined)
    return (
      <h2>
        <button type="button" className="ux-name" title="Rename" onClick={() => setText(one.title)}>
          {one.title}
        </button>
      </h2>
    );
  const done = async () => {
    if (text.trim() === "" || text.trim() === one.title || (await onName(text))) setText(undefined);
  };
  return (
    <form
      className="ux-name-form"
      onSubmit={(event) => {
        event.preventDefault();
        void done();
      }}
    >
      <input
        className="wsp-field"
        aria-label="Name"
        autoFocus
        maxLength={MOST.title}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => void done()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          setText(undefined);
        }}
      />
    </form>
  );
}

function AddPictures({ held, onDone }: { held: Held; onDone: () => void }) {
  const [problem, setProblem] = useState<string>();
  return (
    <div className="ux-panel">
      <SourcePicker most={MOST.screens - held.one.screens.length} onProblem={setProblem}>
        {(source) => (
          <>
            {problem === undefined ? null : <Problem>{problem}</Problem>}
            <div className="ux-actions">
              <Button disabled={source === undefined || held.busy !== undefined} onClick={() => void held.addPictures(source!).then((added) => added && onDone())}>
                {held.busy === "pictures" ? "Adding…" : "Add"}
              </Button>
              <Button look="quiet" onClick={onDone}>
                Never mind
              </Button>
            </div>
          </>
        )}
      </SourcePicker>
    </div>
  );
}

type Coders = Pick<ReturnType<typeof useCoders>, "coders" | "coder"> & { onChoose: (id: string) => void };

/** Ask for the first set, or another. What another should do differently is said in the conversation. */
function NextSet({ held, onTalk, coders, coder, onChoose }: { held: Held; onTalk: () => void } & Coders) {
  const { one, busy } = held;
  const [note, setNote] = useKept(`ux-studio.next.${one.id}`);
  const first = one.rounds.length === 0;
  const [works, setWorks] = useState(one.rounds.at(-1)?.works ?? one.screens.some((screen) => screen.fresh));
  const draw = async () => {
    if (coder !== undefined && (await held.askForSet({ note, from: null, works, coder: coder.id }))) setNote("");
  };
  return (
    <form
      className="ux-next"
      onSubmit={(event) => {
        event.preventDefault();
        void draw();
      }}
    >
      {first ? (
        <input className="wsp-field" aria-label="Anything to say about the first set?" placeholder="Anything it should know?" maxLength={MOST.note} value={note} onChange={(event) => setNote(event.target.value)} />
      ) : (
        <button type="button" className="ux-link" onClick={onTalk}>
          Say what should be different
        </button>
      )}
      <Working on={works} onChange={setWorks} />
      <CoderPicker coders={coders} coder={coder} onChoose={onChoose} label="Drawn by" />
      <Button type="submit" look={first ? "primary" : undefined} disabled={busy !== undefined || coder === undefined}>
        {busy === "set" ? "Handing it over…" : first ? "Draw ideas" : "Ask for a new set"}
      </Button>
    </form>
  );
}

/** What the user asked for with a set. */
function Wanted({ one, round }: { one: Brainstorm; round: Round }) {
  const from = round.from === null ? undefined : ideaOf(one, round.from);
  if (round.note === "" && from === undefined) return null;
  return (
    <p className="ux-wanted">
      {from === undefined ? null : <>From “{from.title}”. </>}
      {round.note === "" ? null : <>You said: {round.note}</>}
    </p>
  );
}

const DRAWING: Readonly<Record<RoundState, (who: string) => string>> = {
  starting: () => "Handing it over…",
  lost: () => "This set never reached a coding agent.",
  stuck: (who) => `${who} never started on this set, and won't any more.`,
  waiting: (who) => `Waiting for ${who} to start.`,
  working: (who) => `${who} is drawing ideas.`,
  asks: (who) => `${who} has a question for you.`,
  pictures: () => "Taking pictures of the ideas…",
  missing: (who) => `${who} finished, but its ideas didn't arrive.`,
};
function Drawing({ held, round, coders, coder, openTask }: { held: Held; round: Round; coders: Coders["coders"]; coder: string | undefined; openTask: WorkstationLinks["openTask"] }) {
  const now = useNow(true);
  const taskOf = useTasks();
  const task = taskOf?.(round.key);
  const state = roundState(round, task, taskOf !== undefined, held.busy === "set", now);
  const who = coderName(task?.assignee ?? round.coder, coders);
  const stuck = state === "lost" || state === "stuck" || state === "missing";
  return (
    <div className="ux-drawing" data-state={state}>
      <div className="ux-ghosts" aria-hidden="true">
        {stuck ? null : [0, 1, 2, 3].map((at) => <i key={at} />)}
      </div>
      <div className="ux-drawing-words">
        <p>
          <strong>{DRAWING[state](who)}</strong> {state === "working" ? <span className="ux-soft">{since(now - round.at)}. You can leave this page.</span> : null}
        </p>
        <span className="ux-actions">
          {state === "lost" ? (
            <Button disabled={held.busy !== undefined || coder === undefined} onClick={() => void held.askForSet({ note: round.note, from: round.from, works: round.works, coder: coder! })}>
              Try again
            </Button>
          ) : null}
          {task === undefined ? null : <Button onClick={() => openTask(task)}>{state === "asks" ? "Answer it" : "Open the task"}</Button>}
          {state === "starting" || state === "pictures" ? null : (
            <Button look="quiet" disabled={held.busy !== undefined} onClick={() => void held.stopSet(round, task)}>
              {held.busy === "stop" ? "Stopping…" : stuck ? "Drop this set" : "Stop"}
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}

function IdeaCard({ held, idea, standing, openTask, onOpen }: { held: Held; idea: Idea; standing: Standing | undefined; openTask: WorkstationLinks["openTask"]; onOpen: () => void }) {
  const { one } = held;
  const chosen = one.chosen.includes(idea.id);
  const screen = one.screens.find((each) => each.id === idea.screen)!;
  const task = standing?.task;
  return (
    <li className="ux-idea-card" data-chosen={chosen || undefined}>
      <button type="button" id={`ux-${one.id}.${idea.id}`} className="ux-idea-open" onClick={onOpen}>
        <Picture brainstorm={one.id} of={idea.noPicture === null ? idea.id : null} alt="" size={screen.size} top none={idea.noPicture === null ? undefined : "It couldn't be drawn"} />
        <span className="ux-idea-words">
          <strong>{idea.title}</strong>
          <span>{idea.why}</span>
        </span>
      </button>
      <footer>
        {standing === undefined ? <span className="ux-soft">{EFFORT[idea.effort]}</span> : <BuildMark state={standing.state} />}
        <CopyPicture brainstorm={one.id} of={idea.noPicture === null ? idea.id : null} name={idea.title}>
          Copy picture
        </CopyPicture>
        <Try one={one} idea={idea} quiet />
        {one.sample ? null : standing === undefined || over(standing) || chosen ? (
          <label className="ux-pick">
            <input type="checkbox" checked={chosen} aria-label={`Build: ${idea.title}`} onChange={(event) => held.choose(idea.id, event.target.checked)} />
            {standing === undefined ? "Build this" : "Build it again"}
          </label>
        ) : task === undefined ? null : (
          <Button look="quiet" aria-label={`Open the task that builds: ${idea.title}`} onClick={() => openTask(task)}>
            {standing.state === "asks" ? "Look at it" : "Open the task"}
          </Button>
        )}
      </footer>
    </li>
  );
}

/** The bar at the bottom: what is chosen, and building it. */
function Chosen({ held, coders, coder, onChoose, onBuilt }: { held: Held; onBuilt: () => void } & Coders) {
  const { one, busy } = held;
  const [note, setNote] = useKept(`ux-studio.build.${one.id}`);
  const build = async () => {
    if (coder === undefined || !(await held.build({ ideas: one.chosen, note, coder: coder.id }))) return;
    setNote("");
    onBuilt();
  };
  const many = one.chosen.length;
  return (
    <form
      className="ux-chosen"
      onSubmit={(event) => {
        event.preventDefault();
        void build();
      }}
    >
      <strong>{many === 1 ? "1 idea chosen" : `${many} ideas chosen`}</strong>
      <input className="wsp-field" aria-label="Anything to add for the build?" placeholder="Anything to add?" maxLength={MOST.note} value={note} onChange={(event) => setNote(event.target.value)} />
      <CoderPicker coders={coders} coder={coder} onChoose={onChoose} label="Built by" />
      <Button type="submit" look="primary" disabled={busy !== undefined || coder === undefined}>
        {busy === "build" ? "Handing it over…" : many === 1 ? "Build it" : `Build ${many} ideas`}
      </Button>
    </form>
  );
}
