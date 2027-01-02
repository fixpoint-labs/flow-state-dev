/** An app: its page, running in its box, at the width it will be used at. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Loading } from "@flow-state-dev/workstation/plugin-ui";
import { useKeeper, useKept } from "./api";
import { boxed, forgive, heard, SANDBOX, stoppedThePage, watch } from "./frame";
import { LIMITS, type Data } from "./rules";
import type { BuiltInProps } from "./kinds";

const WIDTHS = [
  { id: "fit", title: "Fit", width: undefined },
  { id: "phone", title: "Phone", width: 390 },
  { id: "desktop", title: "Desktop", width: 1280 },
] as const;

export function AppView(props: BuiltInProps) {
  const [paused, setPaused] = useState(() => stoppedThePage(props.id));
  if (!paused) return <Kept {...props} />;
  return (
    <div className="af-paused">
      <p>Paused. Workstation stopped answering while this app was running, so it may do that again.</p>
      <Button
        onClick={() => {
          forgive(props.id);
          setPaused(false);
        }}
      >
        Run it anyway
      </Button>
    </div>
  );
}

/** An app starts once what its artifact kept is read: an empty start would look like lost data, and the first change would then be kept over it. */
function Kept(props: BuiltInProps) {
  const { data, failed, retry } = useKept(props.keeps?.artifact);
  const [blind, setBlind] = useState(false);
  if (props.keeps === undefined || blind) return <Running {...props} start={undefined} keeps={undefined} />;
  if (failed !== undefined)
    return (
      <div className="af-paused">
        <p>What this app saved could not be read: {failed}</p>
        <Button onClick={retry}>Try again</Button>
        <Button look="quiet" onClick={() => setBlind(true)}>
          Run it without its saved data
        </Button>
      </div>
    );
  if (data === undefined) return <Loading />;
  return <Running {...props} start={data} />;
}

function Running({ id, content, title, fill, keeps, start, onProblem, onLink, onEscape }: BuiltInProps & { start: Data | undefined }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [run, setRun] = useState(0);
  const [as, setAs] = useState<(typeof WIDTHS)[number]>(WIDTHS[0]);
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const write = keeps?.write === true;
  const [confirming, setConfirming] = useState(false);
  const said = useCallback((text: string) => onProblem?.(text), [onProblem]);
  const keeper = useKeeper(keeps?.artifact, write, start, said);
  // Restart, and a change of size, build the page again from what the app holds now, not from what it first read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const page = useMemo(() => boxed(content, false, start === undefined ? undefined : { data: keeper.mirror.current, write }), [content, run, write]);
  const tell = useRef({ onProblem, onLink, onEscape, keep: keeper.keep });
  useEffect(() => {
    tell.current = { onProblem, onLink, onEscape, keep: keeper.keep };
  });

  useEffect(() => watch(id), [id]);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const said = heard(event, frame.current);
      if (said === undefined) return;
      if ("escape" in said) tell.current.onEscape?.();
      else if ("link" in said) tell.current.onLink?.(said.link);
      else if ("error" in said) tell.current.onProblem?.(`The app reported this error${said.line === undefined ? "" : ` on line ${said.line}`}: “${said.error}”`);
      else if ("data" in said) tell.current.keep(said.data);
      else if ("full" in said) tell.current.onProblem?.(`The app’s saved data is full: an app keeps ${LIMITS.data.toLocaleString("en")} characters at most. What it saved is kept, and what it tried to add is not.`);
      else if ("refused" in said) tell.current.onProblem?.("The app sent changes to its saved data that could not be kept.");
      else if ("cannot" in said) tell.current.onProblem?.(said.cannot === "download" ? "The app tried to download a file, which apps can’t do in here." : "The app tried to open a pop-up message, which apps can’t do in here.");
      else tell.current.onProblem?.(`The app tried to reach ${said.blocked}. Nothing from the web loads in here.`);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  const measure = useCallback((node: HTMLDivElement | null) => {
    if (node === null) return;
    const sized = new ResizeObserver(() => setSpace({ width: node.clientWidth, height: node.clientHeight }));
    sized.observe(node);
    return () => sized.disconnect();
  }, []);

  // A page wider than the space is drawn at its own width and made smaller.
  const scale = as.width === undefined || space.width === 0 ? 1 : Math.min(1, space.width / as.width);
  return (
    <div className="af-app" data-fill={fill || undefined}>
      <div className="af-strip">
        <div className="af-choice" role="group" aria-label="Width">
          {WIDTHS.map((one) => (
            <button key={one.id} type="button" aria-pressed={one === as} onClick={() => setAs(one)}>
              {one.title}
            </button>
          ))}
        </div>
        {scale < 1 ? <span className="af-quiet">Shown at {Math.round(scale * 100)}%</span> : null}
        {keeps !== undefined && !write ? <span className="af-quiet">Changes here aren’t saved.</span> : null}
        <Button look="quiet" onClick={() => setRun(run + 1)}>
          Restart
        </Button>
        {!write || keeps === undefined ? null : confirming ? (
          <>
            <span className="af-quiet">Forget everything this app saved?</span>
            <Button
              onClick={() => {
                setConfirming(false);
                keeper.clear().then(
                  () => setRun((n) => n + 1),
                  (error: unknown) => onProblem?.(`What the app saved could not be cleared: ${error instanceof Error ? error.message : "try again"}`),
                );
              }}
            >
              Start fresh
            </Button>
            <Button look="quiet" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </>
        ) : (
          <Button look="quiet" onClick={() => setConfirming(true)}>
            Start fresh
          </Button>
        )}
      </div>
      <div ref={measure} className="af-stage">
        <iframe
          key={run}
          ref={frame}
          title={title}
          sandbox={SANDBOX}
          srcDoc={page}
          style={{ width: as.width ?? "100%", height: scale < 1 ? space.height / scale : "100%", transform: `translateX(-50%) scale(${scale})` }}
        />
      </div>
    </div>
  );
}
