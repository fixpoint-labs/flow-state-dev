/** The Evidence Board (`teammates.sheets`): a sample to try and a question to ask, then the board. */
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { askTeammate, errorText, usePageClient, useLive } from "./shared/page";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";
import { type Held, useKept, useSampleBoard, useStoredBoard } from "./api";
import { type Chosen, Cork } from "./cork";
import { Panel, type Open } from "./panel";
import { type Board, LONGEST, standings, verdict } from "./rules";
import { SAMPLE } from "./sample";
import "./evidence-board.css";

export default function BoardSheet() {
  const held = useStoredBoard();
  const top = useStartAtTop();
  return (
    <div className="eb-root" ref={top}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn't answering." : "The board didn't load."}</Problem>}
      {!held.loaded ? held.failed === undefined ? <Loading label="Loading the board" /> : null : held.board.question === "" ? <Start held={held} /> : <Case held={held} />}
    </div>
  );
}

/** Teammates opens a tall sheet at its end, as it does a conversation. This one starts at its beginning. */
function useStartAtTop() {
  return useCallback((node: HTMLDivElement | null) => {
    if (node === null) return;
    let left = 12;
    const settle = () => {
      for (let up = node.parentElement; up !== null; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
      if ((left -= 1) > 0) requestAnimationFrame(settle);
    };
    settle();
  }, []);
}

/** Before there is a board: the sample, ready to cut, and the question that starts a real one. */
function Start({ held }: { held: Held }) {
  const sample = useSampleBoard(SAMPLE);
  const [question, setQuestion] = useKept("evidence-board.question", "");
  const [hidden, setHidden] = useKept("evidence-board.sample", "shown");
  const start = (event: FormEvent) => {
    event.preventDefault();
    if (question.trim() === "") return;
    held.edit([{ do: "start", question }]);
    setQuestion("");
  };
  const shown = hidden === "shown";
  return (
    <div className="eb-start">
      <h2>Pin clues to theories. See which one holds.</h2>
      {shown ? (
        <>
          <div className="eb-note">
            <span>
              <strong>Sample.</strong> One string is frayed. Cut it and see what falls.
            </span>
            <Button look="quiet" onClick={() => setHidden("hidden")}>
              Hide sample
            </Button>
          </div>
          <Case held={sample} sample />
        </>
      ) : null}
      <form className="eb-ask" onSubmit={start}>
        <label htmlFor="eb-question">What are you trying to work out?</label>
        <input id="eb-question" className="eb-field" placeholder="Why did…" maxLength={LONGEST.question} value={question} onChange={(event) => setQuestion(event.target.value)} />
        <Button type="submit" look="primary" disabled={question.trim() === ""}>
          Start a board
        </Button>
        {shown ? null : (
          <Button look="quiet" onClick={() => setHidden("shown")}>
            Show me the sample
          </Button>
        )}
      </form>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
    </div>
  );
}

/** One board: who leads, the cork, and the panel. In the sheet, or over the whole window. */
function Case({ held, sample = false }: { held: Held; sample?: boolean }) {
  const { board } = held;
  const [open, setOpen] = useState<Open>();
  const [size, setSize] = useKept("evidence-board.size", "sheet");
  const [here, setHere] = useState(size === "full" && !sample);
  const full = (on: boolean) => {
    setHere(on);
    if (!sample) setSize(on ? "full" : "sheet");
  };
  const chosen: Chosen = open?.kind === "new" ? undefined : open;
  const empty = board.cards.length === 0;
  const panel = sample && !here && open === undefined ? null : <Panel held={held} open={open} onOpen={setOpen} />;
  const body = (
    <div className="eb-case" data-sample={sample || undefined} data-full={here || undefined}>
      <header className="eb-top">
        <h2>{board.question}</h2>
        {sample ? null : <Clear held={held} />}
        {here ? null : (
          <Button className="eb-wide-only" onClick={() => full(true)}>
            Full window
          </Button>
        )}
      </header>
      <Verdict held={held} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <div className="eb-table">
        <div className="eb-place">
          <Cork held={held} chosen={chosen} onChoose={setOpen} />
          {empty ? <p className="eb-empty">Start with a theory: one possible answer. Two make it interesting.</p> : null}
        </div>
        <div className="eb-side" data-narrow-only={panel === null || undefined}>
          {sample ? null : (
            <div className="eb-acts">
              <Button look={empty ? "primary" : undefined} onClick={() => setOpen({ kind: "new", what: "theory" })}>
                Add a theory
              </Button>
              <Button disabled={!board.cards.some((card) => card.kind === "theory")} onClick={() => setOpen({ kind: "new", what: "clue" })}>
                Add a clue
              </Button>
            </div>
          )}
          {sample ? null : <Helpers board={board} />}
          {panel ?? <Panel held={held} open={open} onOpen={setOpen} />}
        </div>
      </div>
    </div>
  );
  return here ? (
    <>
      <p className="eb-elsewhere">The board is open over the whole window.</p>
      <FullWindow title="Evidence Board" onClose={() => full(false)}>
        {body}
      </FullWindow>
    </>
  ) : (
    body
  );
}

/** Who leads, what the last change did, and the way back. */
function Verdict({ held }: { held: Held }) {
  const { board, undo, takeBack } = held;
  const { leader } = standings(board);
  return (
    <div className="eb-verdict" data-leads={leader !== null || undefined}>
      <p>
        <strong key={verdict(board)}>{verdict(board)}</strong>
        {/* Always there, so a change never moves the board. */}
        <span>{undo?.said ?? "A solid clue counts 3, a shaky one 1. Clues against take away."}</span>
      </p>
      {undo === undefined ? null : <Button onClick={takeBack}>Undo</Button>}
      <Announce>{undo === undefined ? "" : `${undo.said} ${verdict(board)}.`}</Announce>
    </div>
  );
}

function Clear({ held }: { held: Held }) {
  const [sure, setSure] = useState(false);
  if (!sure)
    return (
      <Button look="quiet" onClick={() => setSure(true)}>
        New question
      </Button>
    );
  return (
    <span className="eb-acts" role="group" aria-label="Clear this board?">
      <Button look="danger" autoFocus onClick={() => held.edit([{ do: "clear" }])}>
        Clear this board
      </Button>
      <Button look="quiet" onClick={() => setSure(false)}>
        Keep it
      </Button>
    </span>
  );
}

const SLEUTH = { id: "teammates.evidence-board-sleuth", name: "Sleuth", busy: "Sleuth is looking" } as const;
const SKEPTIC = { id: "teammates.evidence-board-skeptic", name: "Skeptic", busy: "Skeptic is digging" } as const;
const quoted = (board: Board) => `The question on the evidence board: “${board.question}”.`;

/** The two teammates who work on the board, and what each said last. */
function Helpers({ board }: { board: Board }) {
  const theories = board.cards.some((card) => card.kind === "theory");
  const attackable = board.ties.some((tie) => tie.side === "for");
  return (
    <div className="eb-helpers">
      <Helper who={SLEUTH} message={`${quoted(board)} ${theories ? "Find up to three clues that tell the theories apart, and pin them." : "Pin two or three theories, then find up to three clues that tell them apart."}`}>
        {theories ? "Ask Sleuth for clues" : "Ask Sleuth to start"}
      </Helper>
      <Helper who={SKEPTIC} disabled={!attackable} message={`${quoted(board)} Attack the leading theory. Fray the string you trust least and say why.`}>
        Ask Skeptic to attack
      </Helper>
    </div>
  );
}

function Helper({ who, message, disabled, children }: { who: typeof SLEUTH | typeof SKEPTIC; message: string; disabled?: boolean; children: ReactNode }) {
  const client = usePageClient();
  // Whether it is at work now, whoever asked: the other window, or its own conversation.
  const { value: conversations } = useLive<{ running?: boolean }[]>("workforce-roster", "workerSessions", { worker: who.id });
  const [asked, setAsked] = useState(false);
  const [said, setSaid] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const busy = asked || conversations?.some((one) => one.running === true) === true;
  const ask = async () => {
    setAsked(true);
    setSaid(undefined);
    setFailed(undefined);
    try {
      const { flow, requestId } = await askTeammate(client, who.id, message);
      const done = await client.flow(flow).request(requestId).result({ pollMs: 500 });
      if (!here.current) return;
      if (done.status !== "completed") setFailed(`${who.name} couldn't finish. ${done.error?.message ?? "Open its conversation to see why."}`);
      else if (typeof done.output === "string" && done.output.trim() !== "") setSaid(done.output.trim());
    } catch (error) {
      if (here.current) setFailed(`${who.name} didn't get that. ${errorText(error)}`);
    }
    if (here.current) setAsked(false);
  };
  return (
    <>
      <Button className="eb-helper" data-who={who.name} data-busy={busy || undefined} disabled={busy || disabled} onClick={() => void ask()}>
        {busy ? who.busy : children}
      </Button>
      {failed === undefined ? null : <Problem>{failed}</Problem>}
      {said === undefined ? null : (
        <div className="eb-said" role="status">
          <p>
            <strong>{who.name}:</strong> {said}
          </p>
          <Button look="quiet" onClick={() => setSaid(undefined)}>
            Close
          </Button>
        </div>
      )}
    </>
  );
}
