/** Where a picture of the app comes from: an app that is running, any address, or images. Used to start a brainstorm and to add to one. */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { FLOW, type Source } from "./api";
import { dataOf, type Image, readImage } from "./image";
import type { Size } from "./rules";

export const SizeTabs = ({ size, onSize }: { size: Size; onSize: (size: Size) => void }) => (
  <div className="ux-tabs" role="group" aria-label="Screen size">
    {(["desktop", "phone"] as const).map((one) => (
      <button key={one} type="button" className="ux-tab" aria-pressed={size === one} onClick={() => onSize(one)}>
        {one === "desktop" ? "Desktop" : "Phone"}
      </button>
    ))}
  </div>
);

type Apps = { browser: boolean; apps: readonly { url: string; title: string }[] };
const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const LAST = "ux-studio.address";

/** What is being given to look at. `most` is how many images may still be added. */
export function useSource(most: number, onProblem: (problem: string | undefined) => void) {
  const client = useClient();
  const [found, setFound] = useState<Apps>();
  const [looking, setLooking] = useState(true);
  const [address, setAddress] = useState(() => localStorage.getItem(LAST) ?? "");
  const [size, setSize] = useState<Size>("desktop");
  const [images, setImages] = useState<readonly Image[]>([]);
  const typed = useRef(address !== "");

  const look = useCallback(async () => {
    setLooking(true);
    try {
      const apps = (await client.view(viewRef(FLOW, "apps"), {} as never)).value as Apps;
      setFound(apps);
      // One app: that is the one. A typed address is never replaced.
      if (!typed.current && apps.apps.length > 0) setAddress(host(apps.apps[0]!.url));
    } catch {
      setFound({ browser: true, apps: [] });
    } finally {
      setLooking(false);
    }
  }, [client]);
  useEffect(() => void look(), [look]);

  const give = useCallback(
    async (files: readonly File[]) => {
      const pictures = files.filter((file) => file.type.startsWith("image/"));
      if (pictures.length === 0) return;
      onProblem(undefined);
      try {
        const read = await Promise.all(pictures.map((file) => readImage(file)));
        const room = Math.min(4, most);
        setImages((now) => [...now, ...read].slice(0, room));
        if (images.length + read.length > room) onProblem(room === 1 ? "There is space for one more picture." : `Up to ${room} pictures at a time. The first ${room} were kept.`);
      } catch (error) {
        onProblem((error as Error).message);
      }
    },
    [images.length, most, onProblem],
  );
  // A picture on the clipboard, wherever the keyboard is on this screen.
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      void give(files);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [give]);

  const source: Source | undefined = images.length > 0 ? { from: "images", images } : address.trim() !== "" ? { from: "app", address: address.trim(), size } : undefined;
  const type = (next: string) => {
    typed.current = true;
    setAddress(next);
    localStorage.setItem(LAST, next);
  };
  return { source, images, takeOut: (at: number) => setImages((now) => now.filter((_, each) => each !== at)), give, address, type, size, setSize, found, looking, look };
}
type Given = ReturnType<typeof useSource>;

/** One box: what to look at on top, `children` under it, and at its foot the images button and `foot`. Images can be dropped anywhere on it. `instead` stands on top when there is nothing to look at. */
export function SourceBox({ given, instead, foot, children }: { given: Given; instead?: ReactNode; foot: ReactNode; children?: ReactNode }) {
  const { images, address, size } = given;
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="ux-box" data-over={over || undefined} onDragOver={(event) => (event.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={(event) => (event.preventDefault(), setOver(false), void given.give([...event.dataTransfer.files]))}>
      {instead !== undefined ? (
        <div className="ux-bar">{instead}</div>
      ) : images.length > 0 ? (
        <ul className="ux-given">
          {images.map((image, at) => (
            <li key={at}>
              <img src={dataOf(image)} alt={image.name} />
              <button type="button" aria-label={`Take out ${image.name}`} title="Take out" onClick={() => given.takeOut(at)}>
                <Drawn d="M4 4l8 8M12 4l-8 8" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="ux-bar">
          <Drawn d="M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c-4 4-4 8 0 12M8 2c4 4 4 8 0 12" />
          <input aria-label="Address of the running app or page" value={address} placeholder="localhost:3000" spellCheck={false} autoCapitalize="off" onChange={(event) => given.type(event.target.value)} />
          <SizeTabs size={size} onSize={given.setSize} />
        </div>
      )}
      {children}
      <div className="ux-foot">
        {instead !== undefined ? null : (
          <Button look="quiet" title="Or drop them here, or paste one" onClick={() => picker.current?.click()}>
            <Drawn d="M8 3.5v9M3.5 8h9" />
            {images.length > 0 ? "Another image" : "Use images instead"}
          </Button>
        )}
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => (void given.give([...(event.target.files ?? [])]), (event.target.value = ""))} />
        {foot}
      </div>
    </div>
  );
}
const Drawn = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The apps running on this computer, each a card that stands up when it is the one, or with `names` only its name. */
export function Running({ given, names = false }: { given: Given; names?: boolean }) {
  const { found, looking, address } = given;
  // With images chosen, an address is of no use.
  if (given.images.length > 0) return null;
  const apps = found?.apps ?? [];
  return (
    <>
      <p className="ux-soft">
        {looking ? (
          "Looking for running apps…"
        ) : (
          <>
            {found?.browser === false ? "Taking pictures of an app needs Google Chrome, Edge or Chromium on the computer Workstation runs on. Images work without it." : apps.length === 0 ? "No running app found. Start yours, or type its address." : "Running on this computer."}{" "}
            <button type="button" className="ux-link" onClick={() => void given.look()}>
              Look again
            </button>
          </>
        )}
      </p>
      {apps.length === 0 ? null : (
        <div className="ux-apps" role="group" aria-label="Running apps" data-names={names || apps.length > 4 || undefined}>
          {apps.map((app) => (
            <button key={app.url} type="button" title={app.title} aria-pressed={host(app.url) === host(address)} onClick={() => given.type(host(app.url))}>
              <strong>{host(app.url)}</strong>
              <span>{app.title || "No title"}</span>
              <svg viewBox="0 0 136 76" aria-hidden="true">
                <rect x="0" y="0" width="136" height="90" rx="6" fill="var(--wash2)" />
                <path d="M9 9h.01M17 9h.01M25 9h.01" stroke="var(--line3)" />
                <rect x="8" y="19" width="30" height="70" rx="3" fill="var(--accent)" />
                <rect x="46" y="19" width="82" height="22" rx="3" fill="var(--team-teal-tile)" />
                <path d="M48 52h76M48 62h54M48 72h66" stroke="var(--line3)" />
              </svg>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
