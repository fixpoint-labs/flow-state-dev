/** One prototype, running in its box and scaled to the space it is given. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { type CodeRead, type Trouble, useCode } from "./api";
import { boxed, forgive, heard, mark, SANDBOX, stoppedThePage, unmark } from "./frame";
import { type Size, STAGES } from "./rules";
import { Button, Loading } from "./shared/parts";

/** How much larger than the stage the canvas may get. */
const ROOM = [1, 1.12, 1.25, 1.4];

export interface StageProps {
  readonly id: string;
  /** What it was drawn for. */
  readonly size: Size;
  /** What a screen reader calls it. */
  readonly label: string;
  /** Whether Tab goes into it. Off on the wall, where a dozen of them would bury the buttons. */
  readonly tabbable?: boolean;
  readonly onTrouble?: (trouble: Trouble) => void;
  /** Escape was pressed inside it. */
  readonly onEscape?: () => void;
}

export function Stage(props: StageProps) {
  const code = useCode(props.id);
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

function Running({ id, size, label, tabbable = false, onTrouble, onEscape, html }: StageProps & { html: string }) {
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
  const [near, setNear] = useState(false);
  const srcDoc = useMemo(() => boxed(html), [html]);
  const tell = useRef({ onTrouble, onEscape });
  // The listener below is set up once per run of the prototype, and must call what the last drawing gave.
  useEffect(() => {
    tell.current = { onTrouble, onEscape };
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
        if (said.tight === "cut") tell.current.onTrouble?.({ cut: true });
      }
      // Still answering a moment after it started: it doesn't hang by itself.
      else
        timer = setTimeout(() => {
          settled = true;
          check();
        }, 700);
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
