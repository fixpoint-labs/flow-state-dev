/** The newsroom (`teammates.sheets`): a tip to send in with a sample to watch, the stories, and one story on its way round. */
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { type Links, newId, useReducedMotion, useSteadyScroll } from "./shared/page";
import { PluginIcon } from "./shared/icon";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { type Stories, useAct, useKept, useStories } from "./api";
import { Route, Slips, SmallRoute, times } from "./route";
import { DESK, inPlay, LONGEST, nowOn, type Story, titleOf } from "./rules";
import { BOUNCED, FRAMES } from "./sample";
import { asText, Open, Paper } from "./story";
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
      {failed === undefined ? null : <Problem onRetry={refresh}>{newsroom === undefined ? "The stories didn't load." : "This may be out of date. Teammates isn't answering."}</Problem>}
      {newsroom === undefined ? (
        failed === undefined ? (
          <Loading label="Loading the stories" />
        ) : null
      ) : story === undefined ? (
        <Front stories={stories} list={newsroom.stories} onOpen={go} left={left.current} />
      ) : (
        <OneStory story={story} stories={stories} onClose={() => go("")} openTeammate={openTeammate} />
      )}
    </div>
  );
}

/** Where a story starts: the tip, then the stories there are, or the sample while there are none. */
function Front({ stories, list, onOpen, left }: { stories: Stories; list: readonly Story[]; onOpen: (id: string) => void; left: string | undefined }) {
  const [tip, setTip] = useKept("the-newsroom.tip", "");
  const { problem, act } = useAct(stories.edit);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (tip.trim() === "") return;
    const id = newId("newsroom");
    if (await act({ do: "send", id, tip })) {
      setTip("");
      onOpen(id);
    }
  };
  return (
    <div className="nr-front">
      <header className="nr-title">
        <PluginIcon size={40} />
        <h2>Send in a tip. Get back a story that was checked.</h2>
      </header>
      <form className="nr-tip" onSubmit={(event) => void send(event)}>
        <label htmlFor="nr-tip">What’s the story?</label>
        {/* A touch screen would cover the sheet with its keyboard, so only a mouse or trackpad gets the focus at once. */}
        <textarea
          id="nr-tip"
          className="nr-field"
          rows={2}
          autoFocus={!list.some((one) => one.id === left) && window.matchMedia?.("(pointer: fine)").matches}
          maxLength={LONGEST.tip}
          placeholder="What changed in this project this month"
          value={tip}
          onChange={(event) => setTip(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) void send(event);
          }}
        />
        <Button type="submit" look="primary" disabled={tip.trim() === ""}>
          Send it in
        </Button>
      </form>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {list.length === 0 ? (
        <Sample />
      ) : (
        <ul className="nr-list" aria-label="Stories">
          {list.map((story) => (
            <li key={story.id}>
              <button type="button" autoFocus={story.id === left} onClick={() => onOpen(story.id)}>
                <span className="nr-list-words">
                  <strong>{titleOf(story)}</strong>
                  <span data-stuck={story.halt?.by === "desk" || undefined}>
                    {nowOn(story)}
                    {story.returns.length === 0 ? null : <span className="nr-hidden">. Sent back {times(story.returns.length)}</span>}
                  </span>
                </span>
                <SmallRoute story={story} />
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

/** The invented story. It opens a moment before the fact-checker sends it back, does that by itself, and plays on when asked. */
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
    <section className="nr-sample" aria-label="Sample story">
      <header>
        <p>
          <strong>Sample.</strong> {step < BOUNCED ? "An invented story, with the fact-checker now." : step === BOUNCED ? "The fact-checker found a wrong date and sent the story back. Nobody asked it to." : "An invented story."}
        </p>
        <Button
          onClick={() => {
            if (playing) return setPlaying(false);
            if (step === last) return setStep(0);
            setStep(step + 1);
            setPlaying(step >= BOUNCED);
          }}
        >
          {playing ? "Pause" : step === last ? "Watch again" : step <= BOUNCED ? "See how it was fixed" : "Play on"}
        </Button>
      </header>
      <Route story={story} tall />
      <Slips story={story} />
      <Now story={story} />
      <Paper story={story} />
    </section>
  );
}

/** Who has it, read out when it changes. */
function Now({ story }: { story: Story }) {
  const working = inPlay(story) && story.halt === null && story.run?.sent != null;
  const count = story.returns.length;
  const back = story.returns.at(-1);
  const line = nowOn(story);
  const tail = story.place === "done" && count === 0 ? "Nothing had to go back." : "";
  return (
    <p className="nr-now" data-working={working || undefined}>
      <strong key={line}>{line}</strong>
      {tail === "" ? null : <span>{tail}</span>}
      <Announce>{back !== undefined && back.fix === null ? `Sent back to ${DESK[back.to].who}: ${back.reason}` : `${line}. ${tail}${story.place === "done" && count > 0 ? `Sent back ${times(count)} on the way.` : ""}`}</Announce>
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
  // The keyboard goes on from the story's title, not from the row that was pressed.
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  /** Put the keyboard on `to` once it is drawn. */
  const then = (to: RefObject<HTMLElement | null>) => requestAnimationFrame(() => to.current?.focus({ preventScroll: true }));
  return (
    <div className="nr-story">
      <nav aria-label="This story">
        <Button look="quiet" onClick={onClose}>
          ← All stories
        </Button>
        <span className="nr-space" />
        {sure ? (
          <span role="group" aria-label="Remove this story?" className="nr-acts">
            <Button look="danger" autoFocus onClick={() => void act({ do: "remove", id: story.id }).then((gone) => gone && onClose())}>
              Remove this story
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
      {done ? null : <Slips story={story} />}
      <div className="nr-status">
        <Now story={story} />
        {done ? (
          <>
            <Copy text={asText(story)} />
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
      <Paper story={story} />
      {done ? <Slips story={story} /> : null}
      {titleOf(story) === story.tip ? null : <p className="nr-hint">Your tip: {story.tip}</p>}
    </div>
  );
}

/** Copies the story, and says when the browser won't. */
function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState<"Copied" | "Couldn’t copy. Select the text instead.">();
  useEffect(() => {
    if (said !== "Copied") return;
    const timer = setTimeout(() => setSaid(undefined), 2_000);
    return () => clearTimeout(timer);
  }, [said]);
  return (
    <>
      <Button
        look="primary"
        onClick={() =>
          // Missing on a page served over plain HTTP from another machine.
          void (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"))).then(
            () => setSaid("Copied"),
            () => setSaid("Couldn’t copy. Select the text instead."),
          )
        }
      >
        {said === "Copied" ? "Copied" : "Copy the story"}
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
