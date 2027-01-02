/** A picture of a version, small, for the gallery: what it looks like, with nothing in it to press or hear. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useContent } from "./api";
import { Sign } from "./bits";
import { linesOf, readDesign } from "./design";
import { Frame, useSpace } from "./design-view";
import { Markdown } from "./document-view";
import { pictureOf } from "./drawing-view";
import { boxed, SANDBOX, stoppedThePage, watch } from "./frame";
import { Drawn, Guard, useKinds } from "./kinds";

/** How wide each is drawn before it is made smaller, in pixels. */
const WIDTH = { app: 1_024, document: 600, other: 720 };
/** Its height to its width. As in the stylesheet. */
const SHAPE = 10 / 16;
/** Only its beginning shows, so a long document isn't read to its end. */
const START = 3_000;

/** `version` is the key its content is stored by. It is read and drawn once it comes near the window, and an app stops when it leaves. */
export function Preview({ kind, version }: { kind: string; version: string }) {
  const [near, setNear] = useState(false);
  const { space, measure } = useSpace();
  const seen = useRef(false);
  if (near) seen.current = true;
  const place = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return;
      const sized = measure(node);
      const looking = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { rootMargin: "150px" });
      looking.observe(node);
      return () => {
        sized?.();
        looking.disconnect();
      };
    },
    [measure],
  );
  return (
    <div ref={place} className="af-shot" data-kind={kind} aria-hidden="true" inert>
      {near || (seen.current && kind !== "app") ? <Picture kind={kind} version={version} space={space} /> : null}
    </div>
  );
}

function Picture({ kind, version, space }: { kind: string; version: string; space: number }) {
  const { text, failed } = useContent(version);
  const kinds = useKinds();
  if (failed !== undefined) return <Sign kind={kind} />;
  if (text === undefined) return null;
  const at = (width: number) => ({ width, height: width * SHAPE, transform: `scale(${space / width})` });
  switch (kind) {
    case "app":
      return <Still key={version} id={version} content={text} style={at(WIDTH.app)} />;
    case "document":
      return (
        <div className="af-shrunk" style={at(WIDTH.document)}>
          <Markdown>{startOf(text)}</Markdown>
        </div>
      );
    case "design":
      return <Screens content={text} space={space} />;
    case "drawing":
      return <img src={pictureOf(text)} alt="" />;
    default:
      return (
        <div className="af-shrunk" style={at(WIDTH.other)}>
          <Guard instead={null}>
            <Drawn kinds={kinds} kind={kind} id={`shot-${version}`} content={text} title="" version={1} />
          </Guard>
        </div>
      );
  }
}

/** Whole lines, so no word or mark is cut in two. */
const startOf = (text: string) => (text.length <= START ? text : text.slice(0, Math.max(text.lastIndexOf("\n", START), 0) || START));

/** An app: it runs for a moment, since many draw themselves, and then stands still. */
function Still({ id, content, style }: { id: string; content: string; style: CSSProperties }) {
  const [stopped] = useState(() => stoppedThePage(id));
  const page = useMemo(() => boxed(content, true), [content]);
  useEffect(() => (stopped ? undefined : watch(id)), [id, stopped]);
  return stopped ? <Sign kind="app" /> : <iframe title="" sandbox={SANDBOX} srcDoc={page} tabIndex={-1} style={style} />;
}

/** The first screen of a design, or the first three when they are phones. */
function Screens({ content, space }: { content: string; space: number }) {
  const design = useMemo(() => readDesign(content), [content]);
  const line = useMemo(() => linesOf(design)[0], [design]);
  if (line === undefined) return <Sign kind="design" />;
  const phone = line.size.width < 600;
  return (
    <div className="af-shot-screens" data-phone={phone || undefined}>
      {line.screens.slice(0, phone ? 3 : 1).map((screen) => (
        <Frame key={screen.name} design={design} screen={screen} size={line.size} scale={(phone ? space * 0.28 : space) / line.size.width} title="" />
      ))}
    </div>
  );
}
