/** One prototype, running in its box and scaled to the space it is given. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { type CodeRead, type Held, type Trouble, useCode } from "./api";
import { boxed, forgive, heard, mark, SANDBOX, stoppedThePage, unmark } from "./frame";
import { type Size, STAGES, type Version } from "./rules";
import { Button, Loading } from "./shared/parts";

/** How much larger than the stage the canvas may get. */
const ROOM = [1, 1.12, 1.25, 1.4];

export interface StageProps {
  readonly id: string;
  /** Which of its takes. */
  readonly take: number;
  /** What it was drawn for. */
  readonly size: Size;
  /** What a screen reader calls it. */
  readonly label: string;
  /** Whether Tab goes into it. Off on the wall, where a dozen of them would bury the buttons. */
  readonly tabbable?: boolean;
  readonly onTrouble?: (trouble: Trouble) => void;
  /** Escape was pressed inside it. */
  readonly onEscape?: () => void;
  /** It has loaded. */
  readonly onReady?: () => void;
  /** Run it at once, wherever on the page it is. */
  readonly eager?: boolean;
}

/** How long a prototype has to load, and after that to break, in milliseconds. */
const TRIAL = { load: 10_000, break: 1_200 } as const;

/** Loads every version here that was built and not tried yet. Each screen has one, for all it answers for. */
export const Trials = ({ held, versions }: { held: Held; versions: readonly Version[] }) =>
  versions.filter((one) => one.state === "trying").map((one) => <Trial key={`${one.id}/${one.take}`} held={held} version={one} size={held.wall.ideas.find((idea) => idea.id === one.idea)?.size ?? "desktop"} />);

/** Loads a version once, out of sight, and tells the wall how that went. */
function Trial({ held, version, size }: { held: Held; version: Version; size: Size }) {
  const { id, take } = version;
  const code = useCode(id, take);
  // An empty one: it loaded, and nothing broke.
  const [broke, setBroke] = useState<string | undefined>(() => (stoppedThePage(id) ? "It never stops, so it froze the page." : undefined));
  const [loaded, setLoaded] = useState(false);
  const running = code.html !== undefined && broke === undefined;
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setBroke(loaded ? "" : "It never finished loading."), loaded ? TRIAL.break : TRIAL.load);
    return () => clearTimeout(timer);
  }, [running, loaded]);
  const { failed, retry } = code;
  const { tried } = held;
  useEffect(() => {
    if (!failed && broke === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    // Until Teammates answers: nothing else would take this version any further.
    const say = () => {
      if (broke === undefined) return retry();
      void tried({ id, take }, broke).catch(() => (timer = setTimeout(say, 3_000)));
    };
    timer = setTimeout(say, broke === undefined ? 3_000 : 0);
    return () => clearTimeout(timer);
    // `retry` is new on every drawing and does the same each time.
  }, [failed, broke, id, take, tried]);
  if (!running) return null;
  return (
    <div className="pw-trial" data-size={size} inert>
      <Stage id={id} take={take} size={size} label={`Checking version ${version.number}`} eager onReady={() => setLoaded(true)} onTrouble={(trouble) => "error" in trouble && setBroke((now) => now ?? trouble.error)} />
    </div>
  );
}

export function Stage(props: StageProps) {
  const code = useCode(props.id, props.take);
  const [held, setHeld] = useState(() => stoppedThePage(props.id));
  if (held)
    return (
      <Blank>
        <p>Paused. Teammates stopped answering while this one was running.</p>
        <Button
          onClick={() => {
            forgive(props.id);
            setHeld(false);
          }}
        >
          Run it
        </Button>
      </Blank>
    );
  return <Loaded {...props} code={code} />;
}

function Loaded({ code, ...props }: StageProps & { code: CodeRead }) {
  if (code.failed)
    return (
      <Blank>
        <p>This one didn’t load.</p>
        <Button onClick={code.retry}>Try again</Button>
      </Blank>
    );
  if (code.html === undefined)
    return (
      <Blank>
        <Loading label="Loading the prototype" />
      </Blank>
    );
  return <Running {...props} html={code.html} />;
}

/** The space of a prototype, with something else in it. */
export const Blank = ({ children }: { children: ReactNode }) => <div className="pw-stage pw-blank">{children}</div>;

function Running({ id, size, label, tabbable = false, onTrouble, onEscape, onReady, eager = false, html }: StageProps & { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(210);
  // The canvas grows a step at a time while the prototype says something is cut off.
  const [step, setStep] = useState(0);
  const tried = useRef(0);
  // Shown once its size is found, so nobody watches it being tried on.
  const [fitted, setFitted] = useState(false);
  const canvas = STAGES[size].width * ROOM[step]!;
  const tall = (canvas * STAGES[size].height) / STAGES[size].width;
  const drawn = useRef(tall);
  drawn.current = tall;
  const [near, setNear] = useState(eager);
  const srcDoc = useMemo(() => boxed(html), [html]);
  const tell = useRef({ onTrouble, onEscape, onReady });
  // The listener below is set up once per run of the prototype, and must call what the last drawing gave.
  useEffect(() => {
    tell.current = { onTrouble, onEscape, onReady };
  });

  // Runs once it comes near the screen, so a long wall costs what is seen of it.
  const space = useCallback((node: HTMLDivElement | null) => {
    if (node === null) return;
    const sized = new ResizeObserver(() => node.clientWidth > 0 && setWidth(node.clientWidth));
    sized.observe(node);
    const seen = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { rootMargin: "200px" });
    seen.observe(node);
    return () => {
      sized.disconnect();
      seen.disconnect();
    };
  }, []);

  // Hears the prototype, and marks it as running until it has shown that it doesn't stop the page.
  useEffect(() => {
    if (!near) return;
    const me = {};
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const inUse = () => document.visibilityState === "visible" && document.activeElement === frame.current;
    const check = () => (inUse() || (!settled && document.visibilityState === "visible") ? mark(id, me) : unmark(id, me));
    const listen = (event: MessageEvent) => {
      const said = heard(event, frame.current);
      if (said === undefined) return;
      if ("error" in said) tell.current.onTrouble?.({ error: said.error });
      else if ("cut" in said) tell.current.onTrouble?.({ cut: true });
      else if ("escape" in said) tell.current.onEscape?.();
      else if ("tight" in said) {
        // It also measures before its frame has the size it was given; that says nothing.
        if (Math.abs(said.tall - drawn.current) > 2) return;
        if (said.tight === "" || tried.current >= ROOM.length) return setFitted(true);
        tried.current += 1;
        if (tried.current < ROOM.length) return setStep(tried.current);
        // More space didn't help, so it goes back to its own size.
        setStep(0);
        setFitted(true);
      }
      // Still answering a moment after it started: it doesn't hang by itself.
      else {
        tell.current.onReady?.();
        timer = setTimeout(() => {
          settled = true;
          check();
        }, 700);
      }
    };
    const show = setTimeout(() => setFitted(true), 1_000);
    const leave = () => unmark(id, me);
    check();
    const beat = setInterval(check, 1_000);
    window.addEventListener("message", listen);
    window.addEventListener("blur", check);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pagehide", leave);
    return () => {
      clearTimeout(timer);
      clearTimeout(show);
      clearInterval(beat);
      window.removeEventListener("message", listen);
      window.removeEventListener("blur", check);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [id, near]);

  return (
    <div ref={space} className="pw-stage">
      {near ? <iframe ref={frame} title={label} sandbox={SANDBOX} srcDoc={srcDoc} tabIndex={tabbable ? 0 : -1} style={{ width: canvas, height: tall, opacity: fitted ? 1 : 0, transform: `scale(${width / canvas})` }} /> : null}
    </div>
  );
}
