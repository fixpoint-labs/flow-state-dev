/** The job list: add jobs and start them, answer what they ask, and take the checked results away. One screen, drawn by the page and by the sheet. */
import { type FocusEvent, type FormEvent, type KeyboardEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type Held, putAside, takeAside, useHands, useJobs, useKept, useSeen } from "./api";
import { Entry, Line, Sure } from "./entry";
import { asCsv, asMarkdown } from "./export";
import { inOrder, isMoving, type Job, LONGEST, MOST_JOBS, see, type Seen, tally } from "./rules";
import { SAMPLE } from "./sample";
import type { Links } from "./shared/page";
import { Announce, Button, Problem } from "./shared/parts";
import "./night-shift.css";

/** Writes a job and picks who does it. The words and the pick are kept in this browser until the job is on the list. */
function Composer({ held, primary, started, focus }: { held: Held; primary: boolean; started: boolean; focus: number }) {
  const hands = useHands();
  const [text, keepText] = useKept("night-shift.draft", "");
  /** What the box holds now: two jobs that fail together both read it before it is drawn again. */
  const holds = useRef(text);
  const setText = (next: string) => {
    holds.current = next;
    keepText(next);
  };
  const [picked, setPicked] = useKept("night-shift.to", "");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus > 0) field.current?.focus();
  }, [focus]);
  const hand = hands?.find((one) => one.key === picked) ?? hands?.[0];
  const full = held.list.jobs.length >= MOST_JOBS;
  const add = async () => {
    if (hand === undefined || full || text.trim() === "") return;
    const { to, toName, codeWith } = hand;
    const sent = text;
    // The next one can be typed, and sent, while this one is on its way.
    setText("");
    field.current?.focus();
    const added = await held.add({ text: sent, to, toName, codeWith });
    if (!added) putAside(sent);
    if (holds.current === "") setText(takeAside() ?? "");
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
  return (
    <form className="ns-composer" onSubmit={submit}>
      <label htmlFor="ns-job">What needs doing?</label>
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
        <Button type="submit" look={primary ? "primary" : undefined} disabled={hand === undefined || full || text.trim() === ""}>
          {started ? "Add and start" : "Add job"}
        </Button>
      </div>
      {/* The box stays: whoever is typing the next job keeps their words and their place. */}
      {full ? <p className="ns-soft">The list holds {MOST_JOBS} jobs. {started ? "Clear or remove some to add this one." : "Start these before you add more."}</p> : null}
    </form>
  );
}

/** What a finished list looks like, until there is a job of the user's own. */
function Sample({ onHide }: { onHide: () => void }) {
  const seen = inOrder(SAMPLE.jobs.map((job) => see(SAMPLE, job, undefined, Date.now())));
  return (
    <section className="ns-sample" aria-label="Sample of a finished list">
      <div className="ns-sample-bar">
        <span>
          <strong>Sample.</strong> What a list looks like once the jobs have run.
        </span>
        <Button look="quiet" onClick={onHide}>
          Hide sample
        </Button>
      </div>
      <ul className="ns-card ns-entries">
        {seen.map((one) => (
          <Entry key={one.job.id} one={one} />
        ))}
      </ul>
    </section>
  );
}

/** The whole list, out of the app: copied as Markdown or saved as a spreadsheet file. */
function Export({ seen }: { seen: readonly Seen[] }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (said === "") return;
    const timer = setTimeout(() => setSaid(""), 4_000);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asMarkdown(seen));
      setSaid("Copied");
    } catch {
      // Not there over plain HTTP, and the browser can refuse.
      setSaid("This browser didn't allow copying. Download the file instead.");
    }
  };
  const save = () => {
    // The mark at the start is how a spreadsheet knows the file is UTF-8.
    const url = URL.createObjectURL(new Blob(["\ufeff", asCsv(seen)], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "job-list.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  return (
    <span className="ns-export">
      <Button onClick={() => void copy()}>Copy as Markdown</Button>
      <Button onClick={save}>Download CSV</Button>
      <span role="status" className="ns-soft">
        {said}
      </span>
    </span>
  );
}

/** Keeps a number with its word when a headline wraps. */
const together = (text: string) => text.replace(/(\d) /g, "$1\u00a0");
const STAY_ON = "They run on this computer, so it has to stay on and awake with Teammates running. You can close this page.";
/** The headline, and the one thing to know now. */
function wordsOf({ list, busy }: Held, seen: readonly Seen[]): [string, string] {
  const many = seen.length;
  if (many === 0) return ["Hand over several jobs at once", "Each goes to the teammate you pick. Job Checker compares each result with what you asked for, and shows the words it went by."];
  if (list.startedAt === null) return [many === 1 ? "1 job ready to start" : `${many} jobs ready to start`, "Add more, or start them. They run side by side."];
  if (seen.some(({ job, is }) => job.taskId === null && (is === "queued" || busy.has(job.id)))) return ["Handing out the jobs", "Keep this page open until they have all started."];
  if (seen.some((one) => one.is === "unsent")) return [tally(seen), "Keep this page open while the rest are handed out, or start them below."];
  if (seen.some((one) => isMoving(one.is))) return [tally(seen), STAY_ON];
  const needs = seen.filter((one) => one.is === "needs");
  if (needs.length > 0) return [tally(seen), needs.some((one) => one.wait?.takes !== "elsewhere") ? "Answer, and the job goes on." : "Open the job and press See the question."];
  return [tally(seen), "Send back anything that isn't what you asked for."];
}

/** Teammates leaves the keyboard on the sidebar when a sheet opens. Bring it in, to the box for a job or to the list; keep it there; give it back at the end. */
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
  // A button or a field can go away under the keyboard, in answer to it or because a job moved on. The keyboard goes to the headline.
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (last.current === null || last.current.isConnected || document.activeElement !== document.body) return;
    // Never into another field: what is being typed would go to the wrong job.
    headline.current?.focus({ preventScroll: true });
  });
  return (event: FocusEvent) => {
    last.current = event.target;
  };
}

/** Whether `node` has space for a job beside the list. */
function useWide(node: HTMLElement | null, on: boolean): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (node === null || !on) return;
    const measure = () => setWide(node.clientWidth >= 860);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, on]);
  return wide && on;
}

export interface JobsProps {
  readonly links: Links;
  /** The job that is open beside the list, and how to open another. Without it every job is drawn whole, in the list. */
  readonly item?: string;
  readonly onOpen?: (id: string) => void;
}
export function Jobs({ links, item, onOpen }: JobsProps) {
  const held = useJobs();
  const { list, busy } = held;
  const { seen, ready } = useSeen(list, true);
  const root = useRef<HTMLDivElement | null>(null);
  const headline = useRef<HTMLHeadingElement>(null);
  const onFocus = useKeyboardIn(root, headline, held.loaded && ready);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const place = useCallback((now: HTMLDivElement | null) => {
    root.current = now;
    setNode(now);
  }, []);
  const wide = useWide(node, onOpen !== undefined);
  /** The job that is open while the user hasn't picked one: it stays, whatever moves up the list meanwhile. */
  const stays = useRef<string>(undefined);
  const [hidden, setHidden] = useKept("night-shift.sample-hidden", "");
  const [focus, setFocus] = useState(0);
  const handing = busy.has("start") || busy.has("add") || list.jobs.some((job) => job.taskId === null && busy.has(job.id));
  // Closing the page halfway through would leave jobs that never start.
  useEffect(() => {
    if (!handing) return;
    const hold = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [handing]);

  /** When this window last tried to pick up a job. While Teammates is away a try fails, so it is made again later. */
  const picked = useRef(new Map<string, number>());
  useEffect(() => {
    const left = seen.find(({ job, is }) => is === "unsent" && job.refused === null && Date.now() - (picked.current.get(job.id) ?? 0) > 15_000);
    if (left === undefined || busy.size > 0 || !ready) return;
    picked.current.set(left.job.id, Date.now());
    void held.resume(left.job);
  });

  const started = list.startedAt !== null;
  const shown = started ? inOrder(seen) : seen;
  const open = shown.find((one) => one.job.id === item) ?? shown.find((one) => one.job.id === stays.current) ?? shown[0];
  useEffect(() => {
    stays.current = open?.job.id;
  });

  if (!held.loaded || !ready)
    return held.failed === undefined ? (
      <div className="ns-root" role="status" aria-label="Loading your jobs">
        <div className="ns-loading" aria-hidden>
          <i />
          <i />
          <i />
        </div>
      </div>
    ) : (
      <div className="ns-root" role="alert">
        <header className="ns-head">
          <h2 className="ns-headline">Can't reach Teammates</h2>
          <p>Your jobs are kept. Check that Teammates is running, then try again.</p>
        </header>
        <span>
          <Button look="primary" onClick={held.refresh}>
            Try again
          </Button>
        </span>
      </div>
    );

  const [title, under] = wordsOf(held, seen);
  const firstNeed = shown.find((one) => one.is === "needs" && one.wait?.takes !== "elsewhere");
  const finished = seen.filter((one) => one.is === "done").map((one) => one.job.id);
  const done = finished.length;
  const start = async () => {
    const going = held.start();
    // The button that was pressed goes, and the headline says what is happening.
    root.current?.scrollIntoView({ block: "start" });
    headline.current?.focus({ preventScroll: true });
    await going;
  };
  const edit = async (job: Job) => {
    if (!(await held.drop(job))) return;
    // What was half-written comes back once this one is on the list again.
    const half = localStorage.getItem("night-shift.draft") ?? "";
    if (half.trim() !== "") putAside(half);
    localStorage.setItem("night-shift.draft", job.text);
    localStorage.setItem("night-shift.to", job.codeWith === null ? job.to : `${job.to} ${job.codeWith}`);
    setFocus((n) => n + 1);
  };
  const entry = (one: Seen, beside: boolean) => <Entry key={one.job.id} one={one} held={held} primary={beside ? one.is === "needs" : one === firstNeed} beside={beside} links={links} onEdit={(job) => void edit(job)} />;
  const sample = list.jobs.length === 0 && hidden === "" ? <Sample onHide={() => setHidden("yes")} /> : null;
  return (
    <div
      ref={place}
      tabIndex={-1}
      className="ns-root"
      data-wide={wide || undefined}
      onFocus={onFocus}
    >
      <div className="ns-main">
        {held.failed === undefined ? null : <Problem onRetry={held.refresh}>Teammates isn't answering, so this may be out of date.</Problem>}
        {held.problem === undefined ? null : <Problem onClose={held.dismiss}>{held.problem}</Problem>}
        <Announce>{started ? title : ""}</Announce>
        <header className="ns-head">
          <h2 ref={headline} tabIndex={-1} className="ns-headline">
            {together(title)}
          </h2>
          <p>{under}</p>
        </header>
        <Composer key={`composer ${focus}`} held={held} primary={list.jobs.length === 0} started={started} focus={focus} />
        {list.jobs.length === 0 ? null : (
          <section className="ns-card" aria-label="Your jobs">
            <ul className="ns-entries">{shown.map((one) => (wide ? <Line key={one.job.id} one={one} open={one === open} onOpen={() => onOpen!(one.job.id)} /> : entry(one, false)))}</ul>
            <div className="ns-foot">
              {started ? (
                <>
                  <Export seen={shown} />
                  {done > 0 ? <Sure label="Clear finished" question={`Take ${done === 1 ? "1 finished job and its answer" : `${done} finished jobs and their answers`} off the list?`} yes="Clear" no="Keep" busy={busy.size > 0} onYes={() => void held.clear(finished)} /> : null}
                </>
              ) : (
                <>
                  <p className="ns-soft">
                    <strong>This computer has to stay on.</strong> If it sleeps, the jobs wait until it wakes, and one may start over.
                  </p>
                  <Button look="primary" disabled={busy.size > 0} onClick={() => void start()}>
                    {seen.length === 1 ? "Start 1 job" : `Start ${seen.length} jobs`}
                  </Button>
                </>
              )}
            </div>
          </section>
        )}
        {wide ? null : sample}
      </div>
      {wide ? <div className="ns-side">{open === undefined ? sample : <section aria-label="The open job">{entry(open, true)}</section>}</div> : null}
    </div>
  );
}
