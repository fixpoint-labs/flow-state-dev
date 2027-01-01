/** The pictures in a message to UX Studio: chosen, pasted or dropped, sent up at once, and drawn over the words and in the conversation. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileContent } from "@flow-state-dev/core/items";
import { useFlowContext, type DraftSendAttachments } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/workstation/plugin-ui";
import { type Image, readImage } from "./image";

/** At most this many go with one message. */
const MOST = 4;
/** The longest side, in pixels, of a picture a model gets: a larger one is only slower. */
const MODEL_EDGE = 1_568;

interface Picture {
  readonly id: string;
  readonly name: string;
  readonly status: "uploading" | "ready" | "refused";
  /** As the brainstorm keeps it, for the coding agent. */
  readonly image?: Image;
  /** Which of the page's own pictures it is. The coding agent has those already. */
  readonly own?: string;
  /** As the message carries it, for the model. */
  readonly file?: FileContent;
}
export const dataOf = (image: Pick<Image, "base64">): string => `data:image/${image.base64.startsWith("/9j/") ? "jpeg" : "png"};base64,${image.base64}`;
const blobOf = (image: Image): Blob => new Blob([Uint8Array.from(atob(image.base64), (char) => char.charCodeAt(0))], { type: image.base64.startsWith("/9j/") ? "image/jpeg" : "image/png" });

export interface Pictures extends DraftSendAttachments<string> {
  readonly files: readonly Picture[];
  /** `own` names the picture when it is one of the page's own. */
  readonly add: (files: readonly File[], own?: string) => void;
  readonly remove: (id: string) => void;
  /** The pictures behind what a message carries, but for the page's own. */
  readonly behind: (files: readonly FileContent[]) => readonly Image[];
}
/** The pictures in the box. `upload` puts one where a message can carry it. */
export function usePictures(upload: (data: Blob, name: string) => Promise<FileContent>): Pictures {
  const [files, setFiles] = useState<readonly Picture[]>([]);
  const [refusals, setRefusals] = useState<string[]>([]);
  // Read at once by what follows in the same press.
  const now = useRef(files);
  const going = useRef(new Map<string, Promise<void>>());
  const lost = useRef(0);
  const latest = useRef(upload);
  latest.current = upload;
  const set = useCallback((next: (files: readonly Picture[]) => readonly Picture[]) => setFiles((now.current = next(now.current))), []);
  const remove = useCallback((id: string) => set((all) => all.filter((one) => one.id !== id)), [set]);
  const add = useCallback(
    (given: readonly File[], own?: string) => {
      const pictures = given.filter((file) => file.type.startsWith("image/"));
      const fit = pictures.slice(0, MOST - now.current.length);
      setRefusals([...(pictures.length < given.length ? ["Only pictures can go with a message."] : []), ...(fit.length < pictures.length ? [`Up to ${MOST} pictures go with one message.`] : [])]);
      for (const file of fit) {
        const id = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
        set((all) => [...all, { id, name: file.name || "Picture", status: "uploading", own }]);
        const work = (async () => {
          try {
            const image = await readImage(file);
            const small = Math.max(image.width, image.height) <= MODEL_EDGE ? image : await readImage(file, { width: MODEL_EDGE, height: MODEL_EDGE });
            set((all) => all.map((one) => (one.id === id ? { ...one, image } : one)));
            const sent = await latest.current(blobOf(small), image.name);
            set((all) => all.map((one) => (one.id === id ? { ...one, status: "ready", file: sent } : one)));
          } catch (error) {
            if (!now.current.some((one) => one.id === id)) return; // Taken out meanwhile.
            lost.current += 1;
            setRefusals((all) => [...all, errorText(error)]);
            remove(id);
          } finally {
            going.current.delete(id);
          }
        })();
        going.current.set(id, work);
      }
    },
    [set, remove],
  );
  return useMemo(
    () => ({
      files,
      refusals,
      add,
      remove,
      settle: async () => {
        const sending = now.current.map((one) => one.id);
        const before = lost.current;
        await Promise.all(going.current.values());
        if (lost.current > before) throw new Error("A picture didn’t go up, so nothing was sent.");
        return now.current.flatMap((one) => (one.file === undefined || !sending.includes(one.id) ? [] : [one.file]));
      },
      behind: (sent) => now.current.flatMap((one) => (one.image === undefined || one.own !== undefined || !sent.some((file) => file === one.file) ? [] : [one.image])),
      consume: (ids, shown) => {
        set((all) => all.filter((one) => !ids.includes(one.id)));
        setRefusals((all) => all.filter((one) => !shown.includes(one)));
      },
    }),
    [files, refusals, add, remove, set],
  );
}

/** One of the page's pictures, as a file to put in the box. */
export function fileOf(data: string, name: string): File {
  const [, type, base64] = /^data:([^;]+);base64,(.*)$/s.exec(data)!;
  return new File([Uint8Array.from(atob(base64!), (char) => char.charCodeAt(0))], name, { type });
}

/** The pictures over the words, each with a way to take it out. */
export function Strip({ pictures }: { pictures: Pictures }) {
  if (pictures.files.length === 0) return null;
  return (
    <ul className="ux-strip">
      {pictures.files.map((one) => (
        <li key={one.id} data-state={one.status}>
          {one.image === undefined ? null : <img src={dataOf(one.image)} alt={one.name} />}
          <button type="button" aria-label={`Take out ${one.name}`} title="Take out" onClick={() => pictures.remove(one.id)}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A picture in a message that was sent, which opens large in a tab of its own. */
export function Sent({ file }: { file: FileContent }) {
  const { baseUrl, fetcher } = useFlowContext();
  const [url, setUrl] = useState<string | null>();
  const id = /^fsd-blob:(.+)$/.exec(file.data)?.[1];
  const read = useRef(fetcher);
  read.current = fetcher;
  useEffect(() => {
    if (id === undefined) return setUrl(null);
    let made: string | undefined;
    let over = false;
    // Not as the address of an <img>: that can't carry who asks.
    (read.current ?? fetch)(`${(baseUrl ?? "").replace(/\/+$/, "")}/api/flows/blobs/${encodeURIComponent(id)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        if (!over) setUrl((made = URL.createObjectURL(blob)));
      })
      .catch(() => over || setUrl(null));
    return () => {
      over = true;
      if (made !== undefined) URL.revokeObjectURL(made);
    };
  }, [id, baseUrl]);
  const name = file.filename ?? "Picture";
  if (typeof url !== "string") return <span className="ux-sent">{url === null ? <span className="ux-soft">{name} didn’t load</span> : null}</span>;
  return (
    <a className="ux-sent" href={url} target="_blank" rel="noreferrer" title={name}>
      <img src={url} alt={name} />
    </a>
  );
}
