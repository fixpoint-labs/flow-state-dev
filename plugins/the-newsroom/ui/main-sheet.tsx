/** The newsroom (`teammates.sheets`): what to write or check, the texts there are, and one text on its way round. */
import { type FormEvent, type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { type Links, newId, useReducedMotion, useSteadyScroll } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { type Stories, useAct, useKept, useStories } from "./api";
import { Route, Slips, times } from "./route";
import { DESK, inPlay, type Kind, KIND_IDS, KINDS, LONGEST, nowOn, type Story, titleOf } from "./rules";
import { BOUNCED, FRAMES } from "./sample";
import { asText, Facts, Open, Paper, withSources } from "./story";
import "./the-newsroom.css";

export default function MainSheet({ openTeammate }: Links) {
  const stories = useStories();
  const top = useSteadyScroll();
  const [open, setOpen] = useKept("the-newsroom.open", "");
  const { newsroom, failed, refresh } = stories;
  const story = newsroom?.stories.find((one) => one.id === open);
  /** The screen the user just left, so the keyboard goes on from the right place in the next. */
  const left = useRef<string>(undefined);
  const go = (id: string) => {
    left.current = open === "" ? "front" : open;
    setOpen(id);
  };
  return (
    // A new element for each screen, so each starts at its beginning.
    <div key={story?.id ?? "front"} className="nr-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{newsroom === undefined ? "Your texts didn't load." : "This may be out of date. Teammates isn't answering."}</Problem>}
      {newsroom === undefined ? (
        failed === undefined ? (
          <Loading label="Loading your texts" />
        ) : null
      ) : story === undefined ? (
        <Front stories={stories} list={newsroom.stories} onOpen={go} left={left.current} />
      ) : (
        <OneStory story={story} stories={stories} onClose={() => go("")} openTeammate={openTeammate} />
      )}
    </div>
  );
}

/** Where a text starts: what to write or check, then the texts there are, or the sample while there are none. */
function Front({ stories, list, onOpen, left }: { stories: Stories; list: readonly Story[]; onOpen: (id: string) => void; left: string | undefined }) {
  const [mode, setMode] = useKept("the-newsroom.mode", "check");
  const [kept, setKind] = useKept("the-newsroom.kind", "update");
  const [ask, setAsk] = useKept("the-newsroom.ask", "");
  const [draft, setDraft] = useKept("the-newsroom.draft", "");
  const [about, setAbout] = useKept("the-newsroom.about", "");
  const { problem, act } = useAct(stories.edit);
  const kind = KIND_IDS.find((one) => one === kept) ?? "update";
  const checking = mode !== "write";
  const ready = (checking ? draft : ask).trim() !== "";
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    const id = newId("newsroom");
    if (!(await act(checking ? { do: "send", id, kind, tip: about, draft } : { do: "send", id, kind, tip: ask }))) return;
    if (checking) {
      setDraft("");
      setAbout("");
    } else setAsk("");
    onOpen(id);
  };
  // A touch screen would cover the sheet with its keyboard, so only a mouse or trackpad gets the focus at once.
  const focus = !list.some((one) => one.id === left) && window.matchMedia?.("(pointer: fine)").matches;
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) void send(event as unknown as FormEvent);
  };
  return (
    <div className="nr-front">
      <header className="nr-title">
        <h2>Every fact checked before you send it</h2>
        <p>Your team looks up each claim, corrects what is wrong and shows you the source.</p>
      </header>
      <form className="nr-start" onSubmit={(event) => void send(event)} onKeyDown={keys}>
        <fieldset className="nr-modes">
          <legend className="nr-hidden">What do you need?</legend>
          {(["check", "write"] as const).map((one) => (
            <label key={one}>
              <input type="radio" name="nr-mode" checked={checking === (one === "check")} onChange={() => setMode(one)} />
              {one === "check" ? "Check my draft" : "Write it for me"}
            </label>
          ))}
        </fieldset>
        {checking ? (
          <>
            <label htmlFor="nr-draft">Your draft</label>
            <textarea id="nr-draft" className="nr-field" rows={6} autoFocus={focus} maxLength={LONGEST.body} placeholder="Paste an email, a release note or a post" value={draft} onChange={(event) => setDraft(event.target.value)} />
            <label htmlFor="nr-about">Where to look (optional)</label>
            <input id="nr-about" className="nr-field" maxLength={LONGEST.tip} placeholder="CHANGELOG.md, docs/plans.md or a web address" value={about} onChange={(event) => setAbout(event.target.value)} />
          </>
        ) : (
          <>
            <label htmlFor="nr-ask">What should it say?</label>
            <textarea id="nr-ask" className="nr-field" rows={6} autoFocus={focus} maxLength={LONGEST.tip} placeholder="Version 2.3 is out. Say what is new for customers, from CHANGELOG.md." value={ask} onChange={(event) => setAsk(event.target.value)} />
          </>
        )}
        <div className="nr-acts">
          <label className="nr-kind">
            It is a
            <select className="nr-field" value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
              {KIND_IDS.map((one) => (
                <option key={one} value={one}>
                  {KINDS[one].name}
                </option>
              ))}
            </select>
          </label>
          <span className="nr-space" />
          <Button type="submit" look="primary" disabled={!ready}>
            {checking ? "Check it" : "Write it"}
          </Button>
        </div>
      </form>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {list.length === 0 ? (
        <Sample />
      ) : (
        <ul className="nr-list" aria-label="Your texts">
          {list.map((story) => (
            <li key={story.id}>
              <button type="button" autoFocus={story.id === left} onClick={() => onOpen(story.id)}>
                <strong>{titleOf(story)}</strong>
                <span>{KINDS[story.kind].name}</span>
                <span data-stuck={story.halt?.by === "desk" || undefined}>{nowOn(story)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** How long the sample stays on one step. */
const STEP_MS = 1_900;

/** The invented email. It opens a moment before the fact-checker sends it back, does that by itself, and plays on when asked. */
function Sample() {
  const still = useReducedMotion();
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = FRAMES.length - 1;
  useEffect(() => {
    if (step !== 0 && !playing) return;
    if (step === last) return setPlaying(false);
    const timer = setTimeout(() => setStep(step + 1), step === 0 ? (still ? 0 : 1_100) : STEP_MS);
    return () => clearTimeout(timer);
  }, [step, playing, still, last]);
  const story = FRAMES[step]!;
  return (
    <section className="nr-sample" aria-label="Sample">
      <header>
        <p>
          <strong>Sample.</strong> {step === BOUNCED ? "The fact-checker found two mistakes in this draft and sent it back." : "An invented customer email."}
        </p>
        <Button
          onClick={() => {
            if (playing) return setPlaying(false);
            if (step === last) return setStep(0);
            setStep(step + 1);
            setPlaying(step >= BOUNCED);
          }}
        >
          {playing ? "Pause" : step === last ? "Watch again" : step <= BOUNCED ? "See it fixed" : "Play on"}
        </Button>
      </header>
      <Route story={story} roomy />
      <Now story={story} />
      <Slips story={story} />
      <Paper story={story} />
      <Facts story={story} />
    </section>
  );
}

/** Who has it, read out when it changes. */
function Now({ story }: { story: Story }) {
  const working = inPlay(story) && story.halt === null && story.run?.sent != null;
  const count = story.returns.length;
  const back = story.returns.at(-1);
  const line = nowOn(story);
  const tail = story.place === "done" && count === 0 ? "Nothing had to be corrected." : "";
  return (
    <p className="nr-now" data-working={working || undefined}>
      <strong key={line}>{line}</strong>
      {tail === "" ? null : <span>{tail}</span>}
      <Announce>{back !== undefined && back.fix === null ? `Sent back to ${DESK[back.to].who}: ${back.about.map((one) => one.reason).join(" ")}` : `${line}. ${tail}${story.place === "done" && count > 0 ? `Sent back ${times(count)} on the way.` : ""}`}</Announce>
    </p>
  );
}

function OneStory({ story, stories, onClose, openTeammate }: { story: Story; stories: Stories; onClose: () => void } & Links) {
  const { problem, act } = useAct(stories.edit);
  const [asking, setAsking] = useState(false);
  const [sure, setSure] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const desk = story.place === "done" ? undefined : DESK[story.place];
  const done = desk === undefined;
  // The keyboard goes on from the title, not from the row that was pressed.
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  /** Put the keyboard on `to` once it is drawn. */
  const then = (to: RefObject<HTMLElement | null>) => requestAnimationFrame(() => to.current?.focus({ preventScroll: true }));
  return (
    <div className="nr-story">
      <nav aria-label="This text">
        <Button look="quiet" onClick={onClose}>
          ← All texts
        </Button>
        <span className="nr-space" />
        {sure ? (
          <span role="group" aria-label="Remove this text?" className="nr-acts">
            <Button look="danger" autoFocus onClick={() => void act({ do: "remove", id: story.id }).then((gone) => gone && onClose())}>
              Remove this text
            </Button>
            <Button
              look="quiet"
              onClick={() => {
                setSure(false);
                then(remove);
              }}
            >
              Keep it
            </Button>
          </span>
        ) : (
          <Button ref={remove} look="quiet" onClick={() => setSure(true)}>
            Remove
          </Button>
        )}
      </nav>
      <h2 ref={title} tabIndex={-1}>
        {titleOf(story)}
      </h2>
      <Route story={story} />
      <div className="nr-status">
        <Now story={story} />
        {done ? (
          <>
            <Copy text={asText(story)} label="Copy" look="primary" />
            <Copy text={withSources(story)} label="Copy with sources" />
            <Button ref={change} aria-expanded={asking} onClick={() => setAsking(!asking)}>
              Ask for a change
            </Button>
          </>
        ) : (
          // One button that changes, so the keyboard stays on it.
          <Button look={story.halt === null ? undefined : "primary"} onClick={() => void act({ do: story.halt === null ? "stop" : "resume", id: story.id })}>
            {story.halt === null ? "Stop" : story.halt.by === "you" ? "Carry on" : "Try again"}
          </Button>
        )}
        {done || openTeammate === undefined ? null : (
          <Button look="quiet" onClick={() => openTeammate(desk.worker)}>
            Open {desk.who}
          </Button>
        )}
      </div>
      {story.halt?.by === "desk" ? <Problem>{story.halt.why}</Problem> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {asking && done ? (
        <Change
          onSend={async (to, reason) => {
            if (!(await act({ do: "change", id: story.id, to, reason }))) return;
            setAsking(false);
            then(title);
          }}
          onClose={() => {
            setAsking(false);
            then(change);
          }}
        />
      ) : null}
      {!done && story.halt === null ? <p className="nr-hint">You can leave this screen. Keep Teammates open.</p> : null}
      <Open story={story} />
      {done ? null : <Slips story={story} />}
      <Paper story={story} />
      {done ? <Slips story={story} /> : null}
      <Facts story={story} />
      {story.tip === "" || titleOf(story) === story.tip ? null : (
        <details className="nr-asked">
          <summary>What you asked for</summary>
          <p>{story.tip}</p>
        </details>
      )}
    </div>
  );
}

/** Copies `text`, and says when the browser won't. */
function Copy({ text, label, look }: { text: string; label: string; look?: "primary" }) {
  const [said, setSaid] = useState<"Copied" | "Couldn’t copy. Select the text instead.">();
  useEffect(() => {
    if (said !== "Copied") return;
    const timer = setTimeout(() => setSaid(undefined), 2_000);
    return () => clearTimeout(timer);
  }, [said]);
  return (
    <>
      <Button
        look={look}
        onClick={() =>
          // Missing on a page served over plain HTTP from another machine.
          void (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"))).then(
            () => setSaid("Copied"),
            () => setSaid("Couldn’t copy. Select the text instead."),
          )
        }
      >
        {said === "Copied" ? "Copied" : label}
      </Button>
      {said === undefined || said === "Copied" ? null : <span role="alert">{said}</span>}
    </>
  );
}

/** The user's own send-back: what should change, and who should change it. */
function Change({ onSend, onClose }: { onSend: (to: "report" | "write", reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [to, setTo] = useState<"report" | "write">("write");
  const id = useId();
  return (
    <form
      className="nr-change"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim() !== "") onSend(to, reason);
      }}
    >
      <label htmlFor={id}>What should change?</label>
      <textarea id={id} className="nr-field" autoFocus rows={2} maxLength={LONGEST.reason} value={reason} onChange={(event) => setReason(event.target.value)} />
      <fieldset>
        <legend className="nr-hidden">Who should change it</legend>
        {(["write", "report"] as const).map((desk) => (
          <label key={desk}>
            <input type="radio" name={`${id}-to`} checked={to === desk} onChange={() => setTo(desk)} />
            {desk === "write" ? "Change the wording" : "Fix or add a fact"}
          </label>
        ))}
      </fieldset>
      <div className="nr-acts">
        <Button type="submit" look="primary" disabled={reason.trim() === ""}>
          Send it back to {DESK[to].who}
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
