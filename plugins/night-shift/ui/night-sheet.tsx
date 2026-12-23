/** Night Shift's one sheet: the tray in the evening, the same card through the night, and the outcome in the morning. */
import { type FocusEvent, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Held, useHands, useKept, useNight, useSeen } from "./api";
import { Entry, Sure } from "./entry";
import { inOrder, isMoving, type Job, LONGEST, MOST_JOBS, type Night, NO_NIGHT, see, type Seen, skyOf, tally } from "./rules";
import { SAMPLE } from "./sample";
import { type Links, useStartAtTop } from "./shared/page";
import { Announce, Button, Problem } from "./shared/parts";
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
const STAY_ON = (
  <>
    <strong>This computer has to stay on.</strong> The jobs run here, so keep it awake with Teammates open.
  </>
);
/** The words on the sky: the headline, and the one thing to know now. */
function wordsOf({ night, busy }: Held, seen: readonly Seen[]): [string, ReactNode] {
  const many = seen.length;
  if (many === 0) return ["Drop in jobs tonight. Read one card in the morning.", STAY_ON];
  if (night.startedAt === null) return [many === 1 ? "1 job in the tray" : `${many} jobs in the tray`, STAY_ON];
  if (night.jobs.some((job) => job.taskId === null && busy.has(job.id))) return ["Handing out the jobs", "Keep this page open for a moment."];
  if (skyOf(night, seen) === "night") {
    const moving = seen.filter((one) => isMoving(one.is)).length;
    return [moving === many ? (many === 1 ? "1 job under way" : `${many} jobs under way`) : tally(seen), <>{STAY_ON} You can close this page.</>];
  }
  if (seen.every((one) => one.is === "done")) return [tally(seen), "Everything you asked for is here."];
  const needs = seen.filter((one) => one.is === "needs");
  return [tally(seen), needs.some((one) => one.wait?.takes !== "elsewhere") ? "Answer below, and the job goes on." : needs.length > 0 ? "Open Owl in the sidebar to answer." : `Started at ${clock(night.startedAt)}`];
}

/** Plays the night back once, the first time the finished card is opened: its stars in order, then the dawn. Whoever was here to see it end has seen it. */
function useReplay(night: Night, seen: readonly Seen[], ready: boolean): boolean {
  const over = ready && night.startedAt !== null && skyOf(night, seen) === "dawn";
  const [playing, setPlaying] = useState(false);
  const watched = useRef(false);
  const stars = seen.length;
  // Before the first paint, so the dawn never shows ahead of its night.
  useLayoutEffect(() => {
    if (!ready || night.startedAt === null) return;
    if (!over) {
      watched.current = true;
      return;
    }
    const mark = String(night.startedAt);
    const fresh = !watched.current && localStorage.getItem("night-shift.seen") !== mark && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    localStorage.setItem("night-shift.seen", mark);
    if (fresh) setPlaying(true);
  }, [ready, over, night.startedAt]);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setPlaying(false), 900 + stars * 180);
    return () => clearTimeout(timer);
  }, [playing, stars]);
  return playing;
}

/** Teammates leaves the keyboard on the sidebar when a sheet opens. Bring it in, to the box for a job or to the card; keep it there; give it back at the end. */
function useKeyboardIn(root: RefObject<HTMLDivElement | null>, headline: RefObject<HTMLElement | null>, ready: boolean) {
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
  // A button or a field can go away under the keyboard, in answer to it or because a job moved on. The keyboard stays on the card.
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (last.current === null || last.current.isConnected || document.activeElement !== document.body) return;
    const next = window.matchMedia("(pointer: coarse)").matches ? null : root.current?.querySelector<HTMLElement>(".ns-answer .ns-field");
    (next ?? headline.current)?.focus({ preventScroll: true });
  });
  return (event: FocusEvent) => {
    last.current = event.target;
  };
}

export default function NightSheet(links: Links) {
  const top = useStartAtTop();
  const held = useNight();
  const { night, busy } = held;
  const { seen, ready } = useSeen(night, true);
  const root = useRef<HTMLDivElement | null>(null);
  const headline = useRef<HTMLHeadingElement>(null);
  const onFocus = useKeyboardIn(root, headline, held.loaded && ready);
  const place = useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node;
      top(node);
    },
    [top],
  );
  const replay = useReplay(night, seen, held.loaded && ready);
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

  if (!held.loaded || !ready) {
    const lost = held.failed !== undefined;
    return (
      <div className="ns-root">
        <section className="ns-card" role={lost ? "alert" : "status"} aria-label={lost ? undefined : "Loading tonight's jobs"}>
          <Sky night={NO_NIGHT} seen={[]} now={0} replay>
            {lost ? <h2 className="ns-headline">Can't reach Teammates</h2> : null}
          </Sky>
          {lost ? (
            <div className="ns-foot">
              <p className="ns-soft">The jobs on your card are kept. Check that Teammates is running, then try again.</p>
              <Button look="primary" onClick={held.refresh}>
                Try again
              </Button>
            </div>
          ) : (
            <div className="ns-loading" aria-hidden>
              <i />
              <i />
              <i />
            </div>
          )}
        </section>
      </div>
    );
  }

  const started = night.startedAt !== null;
  const [title, under] = wordsOf(held, seen);
  const shown = started ? inOrder(seen) : seen;
  const firstNeed = shown.find((one) => one.is === "needs" && one.wait?.takes !== "elsewhere");
  const over = started && !seen.some((one) => isMoving(one.is) || one.wait !== null);
  const start = async () => {
    const going = held.start();
    // The night begins at the top, whatever the tray was scrolled to, and the button that was pressed goes.
    root.current?.scrollIntoView({ block: "start" });
    headline.current?.focus({ preventScroll: true });
    await going;
  };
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
    <div ref={place} tabIndex={-1} className="ns-root" onFocus={onFocus}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>Teammates isn't answering, so this may be out of date.</Problem>}
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Announce>{started ? title : ""}</Announce>
      <section className="ns-card" aria-label="Tonight's jobs" data-replay={replay || undefined}>
        <Sky night={night} seen={seen} now={Date.now()} replay={replay}>
          <h2 ref={headline} tabIndex={-1} className="ns-headline">
            {together(title)}
          </h2>
          <p>{under}</p>
        </Sky>
        {started ? null : compose}
        {!started && night.jobs.length > 0 ? (
          <div className="ns-foot ns-ready">
            <p className="ns-soft">They start right away. If this computer sleeps, they wait until it wakes, and one may start over.</p>
            <Button look="primary" disabled={busy.size > 0} onClick={() => void start()}>
              Start the night
            </Button>
          </div>
        ) : null}
        {night.jobs.length === 0 ? null : (
          <ul className="ns-entries">
            {shown.map((one) => (
              <Entry key={one.job.id} one={one} held={held} primary={one === firstNeed} links={links} onEdit={(job) => void edit(job)} onDrop={(job) => void held.drop(job)} />
            ))}
          </ul>
        )}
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
            {over && firstNeed === undefined ? (
              <Sure label="Clear the card" question={seen.length === 1 ? "Clear it? The answer stays with Owl." : `Clear all ${seen.length}? The answers stay with Owl.`} yes="Clear" no="Keep" busy={busy.size > 0} onYes={() => void held.clear()} />
            ) : null}
          </div>
        ) : null}
        {started && adding ? compose : null}
      </section>
      {night.jobs.length === 0 && hidden === "" ? <Sample onHide={() => setHidden("yes")} /> : null}
    </div>
  );
}
