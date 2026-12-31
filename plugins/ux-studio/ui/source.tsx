/** Where a picture of the app comes from: an app that is running, any address, or images. Used to start a brainstorm and to add to one. */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { FLOW, type Source } from "./api";
import { MOST, type Size } from "./rules";

type Image = { readonly name: string; readonly base64: string; readonly width: number; readonly height: number };
/** Read an image file as one the server takes: no larger than it needs to be, and in a type it knows. */
async function readImage(file: File): Promise<Image> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`${file.name} isn't a picture this browser can open.`);
  });
  const by = Math.min(1, 2_000 / bitmap.width, 8_000 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * by));
  canvas.height = Math.max(1, Math.round(bitmap.height * by));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let data = canvas.toDataURL("image/png");
  if (data.length > MOST.fileBytes) data = canvas.toDataURL("image/jpeg", 0.88);
  return { name: file.name.slice(0, 200) || "Image", base64: data.slice(data.indexOf(",") + 1), width: canvas.width, height: canvas.height };
}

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

/** `children` draws what follows, with the source once there is one. `most` is how many images may still be added. */
export function SourcePicker({ most, onProblem, children }: { most: number; onProblem: (problem: string | undefined) => void; children: (source: Source | undefined) => ReactNode }) {
  const client = useClient();
  const [found, setFound] = useState<Apps>();
  const [looking, setLooking] = useState(true);
  const [address, setAddress] = useState(() => localStorage.getItem(LAST) ?? "");
  const [size, setSize] = useState<Size>("desktop");
  const [images, setImages] = useState<readonly Image[]>([]);
  const [over, setOver] = useState(false);
  const typed = useRef(address !== "");
  const picker = useRef<HTMLInputElement>(null);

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
        const read = await Promise.all(pictures.map(readImage));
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
  return (
    <>
      <fieldset className="ux-source" data-over={over || undefined} onDragOver={(event) => (event.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={(event) => (event.preventDefault(), setOver(false), void give([...event.dataTransfer.files]))}>
        <legend>What should it look at?</legend>
        {images.length > 0 ? (
          <ul className="ux-given">
            {images.map((image, at) => (
              <li key={at}>
                <img src={`data:image/${image.base64.startsWith("/9j/") ? "jpeg" : "png"};base64,${image.base64}`} alt={image.name} />
                <Button look="quiet" aria-label={`Take out ${image.name}`} onClick={() => setImages((now) => now.filter((_, each) => each !== at))}>
                  Take out
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <label className="ux-label" htmlFor="ux-address">
              Address of the running app or page
            </label>
            <div className="ux-line">
              <input
                id="ux-address"
                className="wsp-field"
                value={address}
                placeholder="localhost:3000"
                spellCheck={false}
                autoCapitalize="off"
                onChange={(event) => {
                  typed.current = true;
                  setAddress(event.target.value);
                  localStorage.setItem(LAST, event.target.value);
                }}
              />
              <SizeTabs size={size} onSize={setSize} />
            </div>
            <div className="ux-found">
              {found?.apps.map((app) => (
                <button key={app.url} type="button" className="ux-chip" aria-pressed={host(app.url) === address} onClick={() => ((typed.current = true), setAddress(host(app.url)))}>
                  <strong>{host(app.url)}</strong> {app.title}
                </button>
              ))}
              {looking ? <span className="ux-soft">Looking for running apps…</span> : null}
              {!looking && found?.apps.length === 0 ? <span className="ux-soft">No running app found. Start yours, or type its address.</span> : null}
              {looking ? null : (
                <button type="button" className="ux-link" onClick={() => void look()}>
                  Look again
                </button>
              )}
            </div>
            {found?.browser === false ? <p className="ux-soft">Taking pictures of an app needs Google Chrome, Edge or Chromium on the computer Workstation runs on. Images work without it.</p> : null}
          </>
        )}
        <p className="ux-soft">
          {images.length > 0 ? "Add " : "Or "}
          <button type="button" className="ux-link" onClick={() => picker.current?.click()}>
            {images.length > 0 ? "another image" : "choose images"}
          </button>
          , drop them here, or paste one.
        </p>
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => (void give([...(event.target.files ?? [])]), (event.target.value = ""))} />
      </fieldset>
      {children(source)}
    </>
  );
}
