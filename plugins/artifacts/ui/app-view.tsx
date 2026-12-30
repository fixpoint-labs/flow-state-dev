/** An app: its page, running in its box, at the width it will be used at. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { boxed, forgive, heard, SANDBOX, stoppedThePage, watch } from "./frame";
import type { BuiltInProps } from "./kinds";

const WIDTHS = [
  { id: "fit", title: "Fit", width: undefined },
  { id: "phone", title: "Phone", width: 390 },
  { id: "desktop", title: "Desktop", width: 1280 },
] as const;

export function AppView(props: BuiltInProps) {
  const [paused, setPaused] = useState(() => stoppedThePage(props.id));
  if (!paused) return <Running {...props} />;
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

function Running({ id, content, title, fill, onProblem, onLink, onEscape }: BuiltInProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [run, setRun] = useState(0);
  const [as, setAs] = useState<(typeof WIDTHS)[number]>(WIDTHS[0]);
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const page = useMemo(() => boxed(content), [content]);
  const tell = useRef({ onProblem, onLink, onEscape });
  useEffect(() => {
    tell.current = { onProblem, onLink, onEscape };
  });

  useEffect(() => watch(id), [id]);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const said = heard(event, frame.current);
      if (said === undefined) return;
      if ("escape" in said) tell.current.onEscape?.();
      else if ("link" in said) tell.current.onLink?.(said.link);
      else if ("error" in said) tell.current.onProblem?.(`The app reported this error${said.line === undefined ? "" : ` on line ${said.line}`}: “${said.error}”`);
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
        <Button look="quiet" onClick={() => setRun(run + 1)}>
          Restart
        </Button>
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
