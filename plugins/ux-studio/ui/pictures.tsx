/** Pictures: one of a screen or an idea, copying one, and an idea laid over the screen as it is now. */
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { usePicture } from "./api";
import type { Brainstorm, Idea, Screen, Size } from "./rules";
import { Try } from "./try";

/** A picture, or what stands in its place. `top` shows only the start of a tall one. */
export function Picture({ brainstorm, of, alt, size, top, none }: { brainstorm: string; of: string | null; alt: string; size: Size; top?: boolean; none?: string }) {
  const data = usePicture(brainstorm, of);
  return (
    <span className="ux-picture" data-size={size} data-top={top || undefined} data-loading={data === undefined || undefined}>
      {typeof data === "string" ? <img src={data} alt={alt} draggable={false} /> : data === null ? <span className="ux-picture-none">{none ?? "No picture"}</span> : null}
    </span>
  );
}

/** The picture as a PNG, the one kind of image every clipboard takes. */
async function png(data: string): Promise<Blob> {
  const image = new Image();
  image.src = data;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob === null ? reject(new Error("The picture couldn't be redrawn.")) : resolve(blob)), "image/png"));
}

/**
 * Puts a picture itself on the clipboard, to paste into a chat or a document. Nothing while there is
 * no picture. Where the browser won't take one, the button turns into a link that saves the file.
 */
export function CopyPicture({ brainstorm, of, name, children }: { brainstorm: string; of: string | null; name: string; children: string }) {
  const data = usePicture(brainstorm, of);
  const [state, setState] = useState<"copied" | "refused">();
  useEffect(() => {
    if (state !== "copied") return;
    const reset = setTimeout(() => setState(undefined), 1500);
    return () => clearTimeout(reset);
  }, [state]);
  if (typeof data !== "string") return null;
  if (state === "refused")
    return (
      <span className="ux-copy" role="status">
        <a className="ux-link" href={data} download={`${name.replace(/[^\p{L}\p{N}]+/gu, "-")}.${/^data:image\/(\w+)/.exec(data)?.[1] ?? "png"}`}>
          Couldn't copy. Save it
        </a>
      </span>
    );
  const copy = async () => {
    try {
      // The write starts inside the press, with the PNG still to come: Safari refuses one that starts later.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png(data) })]);
      setState("copied");
    } catch {
      setState("refused");
    }
  };
  return (
    <Button look="quiet" className="ux-copy" aria-label={state === "copied" ? `Copied: ${name}` : `Copy the picture: ${name}`} onClick={() => void copy()}>
      <span aria-live="polite">{state === "copied" ? "Copied" : children}</span>
    </Button>
  );
}

/** The idea and the screen as it is now, one over the other, with a line to drag between them. A screen that doesn't exist yet has only the idea. */
export function Compare({ one, idea, screen }: { one: Brainstorm; idea: Idea; screen: Screen }) {
  const brainstorm = one.id;
  // How much of the idea shows, from the right.
  const [at, setAt] = useState(100);
  const now = usePicture(brainstorm, screen.fresh ? null : screen.id);
  const then = usePicture(brainstorm, idea.noPicture === null ? idea.id : null);
  const look = (to: number, word: string): ReactNode => (
    <button type="button" className="ux-tab" aria-pressed={at === to} onClick={() => setAt(to)}>
      {word}
    </button>
  );
  if (idea.noPicture !== null)
    return (
      <div className="wsp-note" data-tone="problem">
        <span>There is no picture of this idea. {idea.noPicture}</span>
      </div>
    );
  return (
    <figure className="ux-compare" data-size={screen.size}>
      <div className="ux-compare-bar">
        {screen.fresh ? null : (
          <>
            <div className="ux-tabs" role="group" aria-label="Which to show">
              {look(0, "Now")}
              {look(50, "Half and half")}
              {look(100, "Idea")}
            </div>
            <span className="ux-soft">Drag across the picture to compare.</span>
          </>
        )}
        <Try one={one} idea={idea} />
        {at === 0 ? (
          <CopyPicture key="now" brainstorm={brainstorm} of={screen.id} name={`${screen.label}, as it is now`}>
            Copy the screen now
          </CopyPicture>
        ) : (
          <CopyPicture key="idea" brainstorm={brainstorm} of={idea.id} name={idea.title}>
            Copy the idea
          </CopyPicture>
        )}
      </div>
      <div className="ux-compare-stage" style={{ "--at": `${100 - at}%`, aspectRatio: `${idea.width} / ${screen.fresh ? idea.height : Math.max(idea.height, (screen.height / screen.width) * idea.width)}` } as CSSProperties}>
        {typeof now === "string" ? <img src={now} alt={`${screen.label}, as it is now`} draggable={false} /> : null}
        {typeof then === "string" ? (
          <span className="ux-compare-over">
            <img src={then} alt={screen.fresh ? idea.title : `${screen.label}, with the idea: ${idea.title}`} draggable={false} />
          </span>
        ) : null}
        {(now === null && !screen.fresh) || then === null ? <span className="ux-picture-none">The picture didn't load.</span> : null}
        <span className="ux-compare-line" hidden={at === 0 || at === 100} />
        {screen.fresh ? null : <input type="range" min={0} max={100} value={100 - at} aria-label="Compare the screen now with the idea" aria-valuetext={`${at}% idea`} onChange={(event) => setAt(100 - Number(event.target.value))} />}
      </div>
    </figure>
  );
}
