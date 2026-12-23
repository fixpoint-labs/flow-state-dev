/** The Evidence Board (`teammates.sheets`): a sample to try and a question to ask, then the board. */
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { messageTeammate, errorText, usePageClient, useLive } from "./shared/page";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";
import { type Held, useKept, useSampleBoard, useStoredBoard } from "./api";
import { type Chosen, Cork } from "./cork";
import { type Open, Opened, Standings } from "./panel";
import { type Board, LONGEST, standings, verdict } from "./rules";
import { SAMPLE } from "./sample";
import "./evidence-board.css";

/** What Teammates may hand a sheet to open other things with. Without it, nothing here is missing but the shortcut. */
type Links = { readonly openTeammate?: (workerId: string) => void };

export default function BoardSheet({ openTeammate }: Links) {
  const held = useStoredBoard();
  const top = useStartAtTop();
  return (
    <div className="eb-root" ref={top}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn't answering." : "The board didn't load."}</Problem>}
      {!held.loaded ? held.failed === undefined ? <Loading label="Loading the board" /> : null : held.board.question === "" ? <Start held={held} /> : <OwnCase held={held} openTeammate={openTeammate} />}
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
  const [question, setQuestion] = useState("");
  const [hidden, setHidden] = useKept("evidence-board.sample", "shown");
  const start = (event: FormEvent) => {
    event.preventDefault();
    if (question.trim() !== "") held.edit([{ do: "start", question }]);
  };
  const shown = hidden === "shown";
  return (
    <div className="eb-start">
      <h2>Pin clues to theories. See which one holds.</h2>
      {shown ? (
        <>
          <p className="eb-sample">
            <span>
              <strong>Sample.</strong> Skeptic doubts one clue. Press the scissors and watch the leader fall.
            </span>
            <Button look="quiet" onClick={() => setHidden("hidden")}>
              Hide sample
            </Button>
          </p>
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

/** The user's own board, with the two teammates who work on it. */
function OwnCase({ held, openTeammate }: { held: Held } & Links) {
  const { board } = held;
  // Sent from here, not from the buttons, so an answer isn't lost when the board changes size.
  const sleuth = useHelper(SLEUTH);
  const skeptic = useHelper(SKEPTIC);
  const theories = board.cards.some((card) => card.kind === "theory");
  const about = `The question on the evidence board: “${board.question}”.`;
  return (
    <Case
      held={held}
      helpers={
        <>
          <Button className="eb-helper" data-busy={sleuth.busy || undefined} disabled={sleuth.busy} onClick={() => sleuth.send(`${about} ${theories ? "Find up to three clues that tell the theories apart, and pin them." : "Pin two or three theories, then find up to three clues that tell them apart."}`)}>
            {sleuth.busy ? "Sleuth is looking" : theories ? "Ask Sleuth for clues" : "Ask Sleuth to start"}
          </Button>
          <Button className="eb-helper" data-busy={skeptic.busy || undefined} disabled={skeptic.busy || !board.ties.some((tie) => tie.side === "for")} onClick={() => skeptic.send(`${about} Attack the leading theory. Fray the string you trust least and say why.`)}>
            {skeptic.busy ? "Skeptic is digging" : "Ask Skeptic to find a weak clue"}
          </Button>
          <Answer from={sleuth} openTeammate={openTeammate} />
          <Answer from={skeptic} openTeammate={openTeammate} />
        </>
      }
    />
  );
}

/** One board: who leads, the cork, and the panel. In the sheet, or over the whole window. */
function Case({ held, sample = false, helpers }: { held: Held; sample?: boolean; helpers?: ReactNode }) {
  const { board } = held;
  const [open, setOpen] = useState<Open>();
  const [size, setSize] = useKept("evidence-board.size", "sheet");
  const [here, setHere] = useState(size === "full" && !sample);
  const opener = useRef<Element>(null);
  const acts = useRef<HTMLDivElement>(null);
  const full = (on: boolean) => {
    setHere(on);
    if (!sample) setSize(on ? "full" : "sheet");
  };
  const show = useCallback((next: Open) => {
    if (next !== undefined) opener.current = document.activeElement;
    // Closed: the keyboard goes back to what opened it.
    else if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true });
    // The first theory takes the empty board's button with it, so go on from the ones below.
    else if (opener.current !== null) requestAnimationFrame(() => acts.current?.querySelector("button")?.focus({ preventScroll: true }));
    setOpen(next);
  }, []);
  const chosen: Chosen = open?.kind === "new" ? undefined : open;
  const empty = board.cards.length === 0;
  const add = (what: "theory" | "clue") => () => show({ kind: "new", what });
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
          <Cork held={held} chosen={chosen} onChoose={show} />
          {!empty || open !== undefined ? null : (
            <div className="eb-empty">
              <h3>What’s one possible answer?</h3>
              <p>Pin it as a theory, then add another to compare.</p>
              <Button look="primary" onClick={add("theory")}>
                Add a theory
              </Button>
            </div>
          )}
        </div>
        <div className="eb-side" data-narrow-only={(sample && !here && open === undefined) || undefined}>
          <Opened held={held} open={open} onOpen={show} />
          {sample ? null : (
            <div ref={acts} className="eb-acts">
              <Button className={empty ? "eb-narrow-only" : undefined} onClick={add("theory")}>
                Add a theory
              </Button>
              {empty ? null : <Button onClick={add("clue")}>Add a clue</Button>}
              {helpers}
            </div>
          )}
          <Standings held={held} onOpen={show} />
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
  const line = useRef<HTMLDivElement>(null);
  // A cut string takes its scissors with it. The keyboard goes on from the way back.
  useEffect(() => {
    if (undo?.edits.some((one) => one.do === "tie") && (document.activeElement === null || document.activeElement === document.body)) line.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [undo]);
  return (
    <div ref={line} className="eb-verdict" data-leads={leader !== null || undefined}>
      <p>
        <strong key={verdict(board)}>{verdict(board)}</strong>
        {/* Always there, so a change never moves the board. */}
        <span>{undo?.said ?? "A solid clue counts 3, a shaky one 1. Clues against subtract."}</span>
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

const SLEUTH = { id: "teammates.evidence-board-sleuth", name: "Sleuth" } as const;
const SKEPTIC = { id: "teammates.evidence-board-skeptic", name: "Skeptic" } as const;
type Helper = ReturnType<typeof useHelper>;

/** A teammate asked from the board: whether it is at work, and what it said or why it couldn't. */
function useHelper(who: typeof SLEUTH | typeof SKEPTIC) {
  const client = usePageClient();
  // At work now, whoever asked: this window, another one, or its own conversation.
  const { value: conversations } = useLive<{ running?: boolean }[]>("workforce-roster", "workerSessions", { worker: who.id });
  const [sending, setSending] = useState(false);
  const [answer, setAnswer] = useState<{ said?: string; failed?: string }>();
  const send = async (message: string) => {
    setSending(true);
    setAnswer(undefined);
    try {
      const { flow, requestId } = await messageTeammate(client, who.id, message);
      const done = await client.flow(flow).request(requestId).result({ pollMs: 500 });
      if (done.status !== "completed") setAnswer({ failed: `${who.name} couldn't finish. ${done.error?.message ?? "Its conversation says why."}` });
      else if (typeof done.output === "string" && done.output.trim() !== "") setAnswer({ said: done.output.trim().replaceAll("**", "") });
    } catch (error) {
      setAnswer({ failed: `${who.name} didn't get that. ${errorText(error)}` });
    }
    setSending(false);
  };
  return { who, busy: sending || conversations?.some((one) => one.running === true) === true, answer, send: (message: string) => void send(message), dismiss: () => setAnswer(undefined) };
}

function Answer({ from: { who, answer, dismiss }, openTeammate }: { from: Helper } & Links) {
  if (answer === undefined) return null;
  return (
    <div className="eb-said" role={answer.failed === undefined ? "status" : "alert"} data-failed={answer.failed !== undefined || undefined}>
      <p>
        {answer.failed ?? (
          <>
            <strong>{who.name}:</strong> {answer.said}
          </>
        )}
      </p>
      {openTeammate === undefined ? null : (
        <Button look="quiet" onClick={() => openTeammate(who.id)}>
          Open conversation
        </Button>
      )}
      <Button look="quiet" onClick={dismiss}>
        Close
      </Button>
    </div>
  );
}
