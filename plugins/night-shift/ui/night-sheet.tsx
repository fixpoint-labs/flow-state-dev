/** Night Shift's one sheet: the tray in the evening, the same card through the night, and the outcome in the morning. */
import { type FormEvent, type KeyboardEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type Held, useHands, useKept, useNight, useSeen } from "./api";
import { Entry } from "./entry";
import { inOrder, isMoving, type Job, LONGEST, MOST_JOBS, see, type Seen, skyOf, tally } from "./rules";
import { SAMPLE } from "./sample";
import { type Links, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { clock, Sky } from "./sky";
import "./night-shift.css";

/** Writes a job and picks who does it. The words and the pick are kept in this browser until the job is in the tray. */
function Composer({ held, primary, started, focus }: { held: Held; primary: boolean; started: boolean; focus: number }) {
  const hands = useHands();
  const [text, setText] = useKept("night-shift.draft", "");
  const [picked, setPicked] = useKept("night-shift.to", "");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus > 0) field.current?.focus();
  }, [focus]);
  const hand = hands?.find((one) => one.key === picked) ?? hands?.[0];
  const busy = held.busy.has("add");
  const full = held.night.jobs.length >= MOST_JOBS;
  const add = async () => {
    if (hand === undefined || busy || full || text.trim() === "") return;
    const { to, toName, codeWith } = hand;
    const sent = text;
    setText("");
    if (await held.add({ text: sent, to, toName, codeWith })) {
      const next = localStorage.getItem("night-shift.draft-next");
      localStorage.removeItem("night-shift.draft-next");
      if (next !== null) setText(next);
    } else setText(sent);
    field.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void add();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void add();
  };
  if (full) return <p className="ns-soft">The tray is full. A night holds {MOST_JOBS} jobs.</p>;
  return (
    <form className="ns-composer" onSubmit={submit}>
      <label htmlFor="ns-job">What should be done by morning?</label>
      <textarea id="ns-job" ref={field} className="ns-field" rows={2} maxLength={LONGEST.text} value={text} placeholder="Compare the three hosting options for the new site" onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
      <div className="ns-composer-foot">
        <label>
          For{" "}
          <select className="ns-field" aria-label="Who does it" value={hand?.key ?? ""} disabled={hands === undefined} onChange={(event) => setPicked(event.target.value)}>
            {hands?.map((one) => (
              <option key={one.key} value={one.key}>
                {one.label}
              </option>
            ))}
          </select>
        </label>
        {started ? <span className="ns-soft">It starts right away.</span> : null}
        <Button type="submit" look={primary ? "primary" : undefined} disabled={hand === undefined || busy || text.trim() === ""}>
          {busy ? "Adding" : started ? "Add and start" : "Drop it in the tray"}
        </Button>
      </div>
    </form>
  );
}

/** What a morning looks like, until there is a job of the user's own. */
function Sample({ onHide }: { onHide: () => void }) {
  const seen = inOrder(SAMPLE.jobs.map((job) => see(SAMPLE, job, undefined, Date.now())));
  return (
    <section className="ns-sample" aria-label="Sample of a morning card">
      <div className="ns-sample-bar">
        <span>
          <strong>Sample.</strong> What a morning looks like.
        </span>
        <Button look="quiet" onClick={onHide}>
          Hide sample
        </Button>
      </div>
      <div className="ns-card">
        <Sky night={SAMPLE} seen={seen} now={SAMPLE.startedAt!}>
          <p className="ns-headline">{together(tally(seen))}</p>
        </Sky>
        <ul className="ns-entries">
          {seen.map((one) => (
            <Entry key={one.job.id} one={one} />
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Keeps a number with its word when a headline wraps. */
const together = (text: string) => text.replace(/(\d) /g, "$1\u00a0");
const COMPUTER = "Leave this computer on and awake, with Teammates running.";
/** The words on the sky: the headline, and the one thing to know now. */
function wordsOf(held: Held, seen: readonly Seen[]): [string, string] {
  const { night, busy } = held;
  const many = seen.length;
  if (many === 0) return ["Drop in jobs tonight. Read one card in the morning.", COMPUTER];
  if (night.startedAt === null) return [many === 1 ? "1 job in the tray" : `${many} jobs in the tray`, COMPUTER];
  if (night.jobs.some((job) => job.taskId === null && busy.has(job.id))) return ["Handing out the jobs", "Keep this page open for a moment."];
  if (skyOf(night, seen) === "night") {
    const moving = seen.filter((one) => isMoving(one.is)).length;
    return [moving === many ? (many === 1 ? "1 job under way" : `${many} jobs under way`) : tally(seen), `${COMPUTER} You can close this page.`];
  }
  return [tally(seen), `Started at ${clock(night.startedAt)}`];
}

/** Teammates leaves the keyboard on the sidebar when a sheet opens. Bring it in: to the box for a job, or to the card. Give it back at the end. */
function useKeyboardIn(root: RefObject<HTMLDivElement | null>, ready: boolean) {
  useEffect(() => {
    if (!ready || root.current === null || root.current.contains(document.activeElement)) return;
    const before = document.activeElement as HTMLElement | null;
    // On a touch screen the box would call up the keyboard.
    const box = window.matchMedia("(pointer: coarse)").matches ? null : root.current.querySelector<HTMLElement>("#ns-job");
    (box ?? root.current).focus({ preventScroll: true });
    return () => {
      if (document.activeElement === null || document.activeElement === document.body) before?.focus?.();
    };
  }, [root, ready]);
}

export default function NightSheet(links: Links) {
  const top = useStartAtTop();
  const held = useNight();
  const root = useRef<HTMLDivElement | null>(null);
  useKeyboardIn(root, held.loaded);
  const place = useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node;
      top(node);
    },
    [top],
  );
  const { night, busy } = held;
  const seen = useSeen(night);
  const [hidden, setHidden] = useKept("night-shift.sample-hidden", "");
  const [adding, setAdding] = useState(false);
  const [focus, setFocus] = useState(0);
  const handing = busy.has("start") || busy.has("add") || night.jobs.some((job) => job.taskId === null && busy.has(job.id));
  // Closing the page halfway through would leave jobs in the tray all night.
  useEffect(() => {
    if (!handing) return;
    const hold = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [handing]);

  if (!held.loaded) return <div className="ns-root">{held.failed === undefined ? <Loading label="Loading tonight's jobs" /> : <Problem onRetry={held.refresh}>Couldn't load your jobs. {held.failed}</Problem>}</div>;

  const started = night.startedAt !== null;
  const [headline, under] = wordsOf(held, seen);
  const shown = started ? inOrder(seen) : seen;
  const firstNeed = shown.find((one) => one.is === "needs" && one.wait?.takes !== "elsewhere");
  const over = started && !seen.some((one) => isMoving(one.is) || one.wait !== null);
  const edit = async (job: Job) => {
    if (!(await held.drop(job))) return;
    // What was half-written comes back once this one is in the tray again.
    const half = localStorage.getItem("night-shift.draft") ?? "";
    if (half.trim() !== "") localStorage.setItem("night-shift.draft-next", half);
    localStorage.setItem("night-shift.draft", job.text);
    localStorage.setItem("night-shift.to", job.codeWith === null ? job.to : `${job.to} ${job.codeWith}`);
    setFocus((n) => n + 1);
  };
  const compose = <Composer key={`composer ${focus}`} held={held} primary={night.jobs.length === 0} started={started} focus={focus} />;
  return (
    <div ref={place} tabIndex={-1} className="ns-root">
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>Teammates isn't answering, so this may be out of date.</Problem>}
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Announce>{started ? headline : ""}</Announce>
      <section className="ns-card" aria-label="Tonight's jobs">
        <Sky night={night} seen={seen} now={Date.now()}>
          <h2 className="ns-headline">{together(headline)}</h2>
          <p>{under}</p>
        </Sky>
        {started ? null : compose}
        {night.jobs.length === 0 ? null : (
          <ul className="ns-entries">
            {shown.map((one) => (
              <Entry key={one.job.id} one={one} held={held} primary={one === firstNeed} links={links} onEdit={(job) => void edit(job)} />
            ))}
          </ul>
        )}
        {!started && night.jobs.length > 0 ? (
          <div className="ns-foot">
            <p className="ns-soft">They start as soon as you press. If the computer sleeps or restarts, a job may start over.</p>
            <Button look="primary" disabled={busy.size > 0} onClick={() => void held.start()}>
              Start the night
            </Button>
          </div>
        ) : null}
        {started ? (
          <div className="ns-foot">
            <Button
              aria-expanded={adding}
              onClick={() => {
                setAdding(!adding);
                if (!adding) setFocus((n) => n + 1);
              }}
            >
              {adding ? "Close" : "Add another job"}
            </Button>
            {over ? (
              <Button disabled={busy.size > 0} onClick={() => void held.clear()}>
                Clear the card
              </Button>
            ) : null}
          </div>
        ) : null}
        {started && adding ? compose : null}
      </section>
      {night.jobs.length === 0 && hidden === "" ? <Sample onHide={() => setHidden("yes")} /> : null}
    </div>
  );
}
