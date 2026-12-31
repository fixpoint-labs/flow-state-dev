/** Trying a working idea: its page over the whole window, in its box, as if it were the app. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, FullWindow, Loading, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { usePage } from "./api";
import { boxed, guarded, heard, SANDBOX } from "./frame";
import { PluginIcon } from "./icon";
import { type Brainstorm, canTry, type Idea, roundOf, type Size, SIZES } from "./rules";

/** "Try it", for an idea that works. Nothing for one that is only a picture. */
export function Try({ one, idea, quiet }: { one: Brainstorm; idea: Idea; quiet?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!canTry(one, idea)) return null;
  return (
    <>
      <Button look={quiet ? "quiet" : undefined} aria-label={`Try it: ${idea.title}`} onClick={() => setOpen(true)}>
        Try it
      </Button>
      {open ? <Trying one={one} first={idea} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The idea, and the others of its set a press away, to compare how each one feels. */
function Trying({ one, first, onClose }: { one: Brainstorm; first: Idea; onClose: () => void }) {
  const [idea, setIdea] = useState(first);
  const others = roundOf(one, first.id)!.ideas.filter((each) => canTry(one, each));
  return (
    <FullWindow title={idea.title} icon={<PluginIcon size={24} />} accent="iris" className="ux-root ux-trying" onClose={onClose}>
      {others.length === 1 ? null : (
        <div className="ux-tabs" role="group" aria-label="Which idea to try">
          {others.map((each, at) => (
            <button key={each.id} type="button" className="ux-tab" aria-pressed={each.id === idea.id} title={each.title} onClick={() => setIdea(each)}>
              {at + 1}. {each.title}
            </button>
          ))}
        </div>
      )}
      <Running key={idea.id} brainstorm={one.id} idea={idea} size={one.screens.find((screen) => screen.id === idea.screen)!.size} onEscape={onClose} />
    </FullWindow>
  );
}

function Running({ brainstorm, idea, size, onEscape }: { brainstorm: string; idea: Idea; size: Size; onEscape: () => void }) {
  const html = usePage(brainstorm, idea.id);
  const srcDoc = useMemo(() => (typeof html === "string" ? boxed(guarded(html)) : undefined), [html]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [broke, setBroke] = useState(idea.broke);
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  });
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const said = heard(event, frame.current);
      if (said === undefined) return;
      if ("escape" in said) escape.current();
      else setBroke((now) => now ?? said.error);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  // At the size it was drawn for. A window too narrow for that shows it smaller.
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sized = new ResizeObserver(([entry]) => setSpace({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    sized.observe(stage.current!);
    return () => sized.disconnect();
  }, []);
  const { width, height, phone } = SIZES[size];
  const scale = Math.min(1, space.width / width);
  const tall = Math.min(space.height / scale, phone ? height : Infinity);
  return (
    <>
      {broke === null ? null : <Problem>Something in this page broke, so parts of it may not work: {broke}</Problem>}
      <div ref={stage} className="ux-stage">
        {html === null ? <Problem>This page didn't load. Close it and try again.</Problem> : srcDoc === undefined || space.width === 0 ? <Loading /> : (
          <div className="ux-stage-size" style={{ width: width * scale, height: tall * scale }}>
            <iframe ref={frame} title={idea.title} sandbox={SANDBOX} srcDoc={srcDoc} style={{ width, height: tall, transform: `scale(${scale})` }} />
          </div>
        )}
      </div>
    </>
  );
}
