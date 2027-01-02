"use client";

/**
 * Attachments for any composer: the files a person adds by paste, the +
 * picker or a drop, drawn above the text with a remove button each, and the
 * plain line that says why a file was refused.
 *
 * A file is checked against the limits set in `@flow-state-dev/core/attachments`,
 * downscaled when it is a large image, and uploaded the moment it is added, so
 * a file the server refuses is refused on its own chip before Send, not after.
 * What Send carries is `take()`: each file's reference (`fsd-blob:<id>`),
 * never its bytes.
 *
 * `useAttachments` holds the state; `AttachmentStrip` draws it; `AttachButton`
 * is the + button with its hidden picker; `AttachmentPreview` draws one file,
 * in the strip and on the person's line in the conversation. `PromptInput` is
 * built on the same hook.
 */

import type { ClipboardEvent, DragEvent, ReactNode, RefObject } from "react";
import type { FileContent } from "@flow-state-dev/core/items";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_LIMITS,
  attachmentKind,
  attachmentMediaType,
  formatKilobytes,
  isTextAttachmentType,
  normalizeMediaType,
  parseBlobRef,
  type FileSource,
} from "@flow-state-dev/core/attachments";
import { FileIcon, PlusIcon, XIcon } from "lucide-react";
import { nanoid } from "nanoid";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ============================================================================
// Types
// ============================================================================

/** What uploads a file: a `@flow-state-dev/client` client, or a flow handle from one (`client.flow(addr)`). */
export interface AttachmentUploader {
  upload(request: { data: Blob; mediaType?: string; filename?: string }): Promise<FileContent>;
}

/** Why a file was not attached. `message` is the line the composer shows. */
export interface AttachmentRefusal {
  code: "type" | "size" | "count" | "upload" | "unavailable";
  message: string;
  filename?: string;
}

/** One file in a draft. */
export interface PendingAttachment {
  id: string;
  filename: string;
  mediaType: string;
  /** Bytes as picked, before any downscale. */
  size: number;
  /** The app's own item it was made from ({@link Attachments.addItem}), whose title its chip shows. */
  source?: FileSource;
  /** A local preview of an image, for the strip only. Never sent. */
  previewUrl?: string;
  status: "uploading" | "ready" | "refused";
  /** The uploaded file, in reference form, once `status` is `ready`. */
  attachment?: FileContent;
  /** Why the server refused it, once `status` is `refused`. */
  refusal?: string;
}

/** Overrides of the contract's limits, for a composer that takes less. */
export interface AttachmentLimitOverrides {
  imagesPerMessage?: number;
  documentsPerMessage?: number;
  /** Files of any kind in one message. */
  maxFiles?: number;
  maxFileBytes?: number;
}

export interface UseAttachmentsOptions {
  /** Where files go. With none, every file is refused by name. */
  client?: AttachmentUploader | null;
  /** The open conversation. A switch drops the draft's files. */
  sessionId?: string | null;
  /** The types the picker offers and the composer takes: a comma list as `<input accept>` reads it, types and `.ext` names. Defaults to every type the contract takes. */
  accept?: string;
  limits?: AttachmentLimitOverrides;
  /** Turns a picked file into the bytes uploaded. Defaults to `downscaleImage`. */
  prepare?: (file: File) => Promise<Blob>;
  /** Called with each refusal, beside the line the strip shows. */
  onRefused?: (refusal: AttachmentRefusal) => void;
}

/** The draft's files and what a composer does with them. */
export interface Attachments {
  files: PendingAttachment[];
  /** The latest batch's refusals, as the strip shows them. */
  refusals: AttachmentRefusal[];
  /** True while any upload is in flight. */
  uploading: boolean;
  /** True while files are dragged over a drop target. */
  dragging: boolean;
  /** The `accept` list the picker uses. */
  accept: string;
  add: (files: File[] | FileList) => void;
  /**
   * Adds something the app holds, as the Markdown file of its text, which says which item it came from. Its chip
   * shows at once under `source`'s title, and Send waits for `read`, which answers the text and the title it has now.
   */
  addItem: (source: FileSource, read: () => Promise<{ title: string; text: string }>) => void;
  remove: (id: string) => void;
  clear: () => void;
  /** Waits for the draft's uploads in flight, then resolves to those files' references, leaving the draft as it is. A file added meanwhile isn't included. Rejects if the draft is cleared meanwhile, as a switch of conversation does. */
  settle: () => Promise<FileContent[]>;
  /** `settle`, then `consume`s them: what Send carries. A file added meanwhile stays, and a second `take` while one waits gets none of the first's files. */
  take: () => Promise<FileContent[]>;
  /**
   * After a Send went out: removes those of `ids` that were sent (uploaded), and the refusal lines in `shown`,
   * the ones on screen when it began. A file refused while Send waited keeps its chip and its line.
   */
  consume: (ids: string[], shown: AttachmentRefusal[]) => void;
  openFileDialog: () => void;
  fileInputRef: RefObject<HTMLInputElement | null>;
  /** For a text box: takes pasted files, leaves pasted text alone. */
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  /** For the element files are dropped on. */
  dropTarget: {
    onDragEnter: (event: DragEvent<HTMLElement>) => void;
    onDragOver: (event: DragEvent<HTMLElement>) => void;
    onDragLeave: (event: DragEvent<HTMLElement>) => void;
    onDrop: (event: DragEvent<HTMLElement>) => void;
  };
}

// ============================================================================
// Helpers
// ============================================================================

/** The longest side, in pixels, an image is downscaled to before upload. */
export const ATTACHMENT_IMAGE_MAX_EDGE = 1568;

const DEFAULT_ACCEPT = ATTACHMENT_ACCEPT;

/** The size that fits `width` × `height` within `maxEdge` on its longest side, or `undefined` when it already fits. */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } | undefined {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return undefined;
  const scale = maxEdge / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * An image downscaled to `maxEdge` on its longest side, in its own type. A GIF
 * (which would lose its frames), a file that isn't an image, one already small
 * enough, and one the browser can't decode are returned as they are; the
 * server checks those.
 */
export async function downscaleImage(file: File, maxEdge = ATTACHMENT_IMAGE_MAX_EDGE): Promise<Blob> {
  const type = normalizeMediaType(file.type);
  if (!type.startsWith("image/") || type === "image/gif") return file;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const size = fitWithin(bitmap.width, bitmap.height, maxEdge);
    if (size === undefined) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** Whether a file named `name` of `type` matches an `accept` list (`image/*`, `image/png`, `.md`, …). A blank list, like `<input accept="">`, takes any type. */
function accepts(accept: string, type: string, name: string): boolean {
  if (accept.trim() === "") return true;
  const lowerName = name.toLowerCase();
  return accept
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .some((pattern) =>
      pattern.startsWith(".")
        ? lowerName.endsWith(pattern)
        : pattern.endsWith("/*")
          ? type.startsWith(pattern.slice(0, -1))
          : type === pattern,
    );
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** A file's size as a person reads it. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The line a server refusal shows, from its HTTP status, or from its error code for a document's own limits. */
function uploadRefusal(name: string, error: unknown, maxFileBytes: number): AttachmentRefusal {
  const status = typeof error === "object" && error !== null ? (error as { status?: unknown }).status : undefined;
  const body = typeof error === "object" && error !== null ? (error as { body?: unknown }).body : undefined;
  const code = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  if (code === "pdf_too_many_pages") {
    return { code: "size", filename: name, message: `${name} is over ${ATTACHMENT_LIMITS.maxPdfPages} pages` };
  }
  if (code === "attachment_text_too_large") {
    return { code: "size", filename: name, message: `${name} is over ${formatKilobytes(ATTACHMENT_LIMITS.maxTextBytes)}` };
  }
  if (code === "pdf_unreadable") return { code: "type", filename: name, message: `${name} can't be opened` };
  if (code === "attachment_not_text") return { code: "type", filename: name, message: `${name} isn't text` };
  if (status === 413) return { code: "size", filename: name, message: `${name} is over ${megabytes(maxFileBytes)}` };
  if (status === 415) return { code: "type", filename: name, message: `${name} isn't supported` };
  if (status === 501) return { code: "unavailable", filename: name, message: "Attachments aren't set up on this server" };
  return { code: "upload", filename: name, message: `${name} couldn't be uploaded` };
}

/** The read route's address for a stored file, or `undefined` when `data` is not a reference. */
export function attachmentReadUrl(data: string, base = ""): string | undefined {
  const id = parseBlobRef(data);
  return id === undefined ? undefined : `${base.replace(/\/+$/, "")}/api/flows/blobs/${id}`;
}

/** An item that can't be sent: why, as its chip says it. */
class ItemRefused extends Error {
  constructor(readonly refusal: AttachmentRefusal) {
    super(refusal.message);
  }
}

/** The Markdown file of an item's `text`. An upload keeps what follows the last slash of a file name, so one in the title is a dash. */
function itemFile(title: string, text: string): File {
  if (text.trim() === "") throw new ItemRefused({ code: "size", filename: title, message: `${title} has no text` });
  const file = new File([text], `${title.replace(/[\\/]/g, "-")}.md`, { type: "text/markdown" });
  if (file.size > ATTACHMENT_LIMITS.maxTextBytes) {
    throw new ItemRefused({ code: "size", filename: title, message: `${title} is over ${formatKilobytes(ATTACHMENT_LIMITS.maxTextBytes)}` });
  }
  return file;
}

const hasFiles = (event: DragEvent<HTMLElement>) => Boolean(event.dataTransfer?.types?.includes("Files"));

// ============================================================================
// The hook
// ============================================================================

/** A composer's attachments: checked, downscaled and uploaded as they are added. */
export function useAttachments(options: UseAttachmentsOptions = {}): Attachments {
  const { client, sessionId, accept = DEFAULT_ACCEPT, limits, prepare = downscaleImage, onRefused } = options;
  const [files, setFiles] = useState<PendingAttachment[]>([]);
  const [refusals, setRefusalState] = useState<AttachmentRefusal[]>([]);
  // Mirrors `refusals` for a Send that snapshots the lines on screen when it begins.
  const refusalsRef = useRef<AttachmentRefusal[]>([]);
  const setRefusals = useCallback((next: (prev: AttachmentRefusal[]) => AttachmentRefusal[]) => {
    refusalsRef.current = next(refusalsRef.current);
    setRefusalState(refusalsRef.current);
  }, []);
  const [dragDepth, setDragDepth] = useState(0);
  // The source of truth, read synchronously by `add` (counts) and `settle`; state mirrors it for drawing.
  const filesRef = useRef<PendingAttachment[]>([]);
  const inFlight = useRef(new Map<string, Promise<void>>());
  // Files a `take` in progress has claimed, so a second Send can't carry them too.
  const reserved = useRef(new Set<string>());
  // How many times the draft has been cleared, so a wait that spans a clear can tell.
  const cleared = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // The latest options, read by callbacks that outlive a render.
  const latest = useRef({ client, prepare, onRefused });
  latest.current = { client, prepare, onRefused };

  const maxFileBytes = limits?.maxFileBytes ?? ATTACHMENT_LIMITS.maxFileBytes;
  const imagesPerMessage = limits?.imagesPerMessage ?? ATTACHMENT_LIMITS.imagesPerMessage;
  const documentsPerMessage = limits?.documentsPerMessage ?? ATTACHMENT_LIMITS.documentsPerMessage;
  const maxFiles = limits?.maxFiles;

  const update = useCallback((next: (prev: PendingAttachment[]) => PendingAttachment[]) => {
    filesRef.current = next(filesRef.current);
    setFiles(filesRef.current);
  }, []);

  const refuse = useCallback((batch: AttachmentRefusal[]) => {
    for (const refusal of batch) latest.current.onRefused?.(refusal);
    setRefusals((prev) => [...prev, ...batch]);
  }, [setRefusals]);

  const upload = useCallback(
    (entry: PendingAttachment, pick: () => Promise<{ data: Blob } & Partial<Pick<PendingAttachment, "filename" | "size" | "source">>>) => {
      const run = (async () => {
        let next: Partial<PendingAttachment> = {};
        try {
          const uploader = latest.current.client;
          if (!uploader) throw Object.assign(new Error("no uploader"), { status: 501 });
          const { data, ...known } = await pick();
          next = known;
          const { filename, source } = { ...entry, ...known };
          const attachment = await uploader.upload({ data, mediaType: entry.mediaType, filename });
          // The uploader's own object, not a copy: the app may know the file by it.
          next = { ...known, status: "ready", attachment: source === undefined ? attachment : Object.assign(attachment, { source }) };
        } catch (error) {
          const { filename, source } = { ...entry, ...next };
          const refusal = error instanceof ItemRefused ? error.refusal : uploadRefusal(source?.title ?? filename, error, maxFileBytes);
          // A file removed while it uploaded, or dropped with its conversation, isn't announced.
          if (filesRef.current.some((f) => f.id === entry.id)) refuse([refusal]);
          next = { ...next, status: "refused", refusal: refusal.message };
        } finally {
          inFlight.current.delete(entry.id);
        }
        // A file removed while it uploaded stays removed.
        update((prev) => prev.map((f) => (f.id === entry.id ? { ...f, ...next } : f)));
      })();
      inFlight.current.set(entry.id, run);
    },
    [maxFileBytes, refuse, update],
  );

  /** The line for one more file of `kind` than a message takes, or `undefined` while one more still fits. */
  const overLimit = useCallback(
    (kind: "image" | "document", { images, documents }: { images: number; documents: number }) =>
      maxFiles !== undefined && images + documents >= maxFiles
        ? `Only ${maxFiles} files per message`
        : kind === "image" && images >= imagesPerMessage
          ? `Only ${imagesPerMessage} images per message`
          : kind === "document" && documents >= documentsPerMessage
            ? `Only ${documentsPerMessage} documents per message`
            : undefined,
    [documentsPerMessage, imagesPerMessage, maxFiles],
  );
  /** The draft's files that count toward the limits, by kind. */
  const counted = () => {
    const kept = filesRef.current.filter((f) => f.status !== "refused");
    const images = kept.filter((f) => attachmentKind(f.mediaType) === "image").length;
    return { images, documents: kept.length - images };
  };

  const add = useCallback(
    (incoming: File[] | FileList) => {
      const list = [...incoming];
      if (list.length === 0) return;
      // Each batch's refusals replace the last batch's.
      setRefusals(() => []);
      if (!latest.current.client) {
        refuse([{ code: "unavailable", message: "Attachments aren't available here" }]);
        return;
      }
      const batch: AttachmentRefusal[] = [];
      const count = counted();
      const overCount = new Set<string>();
      const added: Array<[PendingAttachment, File]> = [];
      for (const picked of list) {
        const name = picked.name || "file";
        // A text-like file is typed by its name: a browser types `.ts` as video.
        const type = attachmentMediaType({ name, type: picked.type });
        if (picked.size > maxFileBytes) {
          batch.push({ code: "size", filename: name, message: `${name} is over ${megabytes(maxFileBytes)}` });
          continue;
        }
        // Text goes in whole or not at all: a file cut to fit would be answered from its start.
        if (isTextAttachmentType(type) && picked.size > ATTACHMENT_LIMITS.maxTextBytes) {
          batch.push({ code: "size", filename: name, message: `${name} is over ${formatKilobytes(ATTACHMENT_LIMITS.maxTextBytes)}` });
          continue;
        }
        const kind = attachmentKind(type);
        if (kind === undefined || !accepts(accept, type, name)) {
          batch.push({ code: "type", filename: name, message: `${name} isn't supported` });
          continue;
        }
        const message = overLimit(kind, count);
        if (message !== undefined) {
          // One line per limit, however many files it turned away.
          if (!overCount.has(message)) batch.push({ code: "count", message });
          overCount.add(message);
          continue;
        }
        count[kind === "image" ? "images" : "documents"] += 1;
        const entry: PendingAttachment = {
          id: nanoid(),
          filename: name,
          mediaType: type,
          size: picked.size,
          status: "uploading",
          ...(kind === "image" ? { previewUrl: URL.createObjectURL(picked) } : {}),
        };
        added.push([entry, picked]);
      }
      if (added.length > 0) update((prev) => [...prev, ...added.map(([entry]) => entry)]);
      if (batch.length > 0) refuse(batch);
      for (const [entry, picked] of added) upload(entry, async () => ({ data: await latest.current.prepare(picked) }));
    },
    [accept, maxFileBytes, overLimit, refuse, update, upload],
  );

  const addItem = useCallback<Attachments["addItem"]>(
    (source, read) => {
      setRefusals(() => []);
      const message = overLimit("document", counted());
      const entry: PendingAttachment = { id: nanoid(), filename: source.title, mediaType: "text/markdown", size: 0, source, status: message === undefined ? "uploading" : "refused", refusal: message };
      update((prev) => [...prev, entry]);
      if (message !== undefined) return refuse([{ code: "count", message }]);
      upload(entry, async () => {
        const item = await read().catch(() => {
          throw new ItemRefused({ code: "unavailable", filename: source.title, message: `${source.title} couldn't be read` });
        });
        const data = itemFile(item.title, item.text);
        return { data, filename: data.name, size: data.size, source: { ...source, title: item.title } };
      });
    },
    [overLimit, refuse, setRefusals, update, upload],
  );

  const remove = useCallback(
    (id: string) =>
      update((prev) => {
        const found = prev.find((f) => f.id === id);
        if (found?.previewUrl) URL.revokeObjectURL(found.previewUrl);
        return prev.filter((f) => f.id !== id);
      }),
    [update],
  );

  const clear = useCallback(() => {
    cleared.current += 1;
    update((prev) => {
      for (const f of prev) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      return [];
    });
    setRefusals(() => []);
  }, [update, setRefusals]);

  const consume = useCallback(
    (ids: string[], shown: AttachmentRefusal[]) => {
      const batch = new Set(ids);
      const sent = (f: PendingAttachment) => batch.has(f.id) && f.status === "ready";
      update((prev) => {
        for (const f of prev) if (sent(f) && f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        return prev.filter((f) => !sent(f));
      });
      const seen = new Set(shown);
      setRefusals((prev) => prev.filter((r) => !seen.has(r)));
    },
    [update, setRefusals],
  );

  // The references of exactly `ids`, once their uploads finish: a file added meanwhile isn't in the batch.
  // Rejects when the draft was cleared meanwhile (a switch of conversation): a Send waiting on it must
  // not go out without the files it was pressed with. Rejects while an item is refused too: the words name it.
  const settleBatch = useCallback(async (ids: string[]) => {
    const at = cleared.current;
    await Promise.all(ids.map((id) => inFlight.current.get(id)).filter((p) => p !== undefined));
    if (cleared.current !== at) throw new Error("The draft's files were cleared while they uploaded");
    const batch = new Set(ids);
    const item = filesRef.current.find((f) => batch.has(f.id) && f.source !== undefined && f.status === "refused");
    if (item !== undefined) throw new Error(`${item.refusal}. Remove it to send without it`);
    return filesRef.current.flatMap((f) => (batch.has(f.id) && f.status === "ready" && f.attachment ? [f.attachment] : []));
  }, []);

  const settle = useCallback(() => settleBatch(filesRef.current.map((f) => f.id)), [settleBatch]);

  const take = useCallback(async () => {
    // Claimed before the wait, so a concurrent take gets none of these.
    const ids = filesRef.current.map((f) => f.id).filter((id) => !reserved.current.has(id));
    for (const id of ids) reserved.current.add(id);
    const shown = refusalsRef.current;
    try {
      const taken = await settleBatch(ids);
      consume(ids, shown);
      return taken;
    } finally {
      for (const id of ids) reserved.current.delete(id);
    }
  }, [settleBatch, consume]);

  const openFileDialog = useCallback(() => fileInputRef.current?.click(), []);

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLElement>) => {
      const pasted: File[] = [];
      for (const item of event.clipboardData?.items ?? []) {
        if (item.kind !== "file") continue;
        const picked = item.getAsFile();
        if (picked) pasted.push(picked);
      }
      if (pasted.length === 0) return;
      event.preventDefault();
      add(pasted);
    },
    [add],
  );

  const dropTarget = useMemo<Attachments["dropTarget"]>(
    () => ({
      onDragEnter: (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragDepth((d) => d + 1);
      },
      onDragOver: (event) => {
        if (hasFiles(event)) event.preventDefault();
      },
      onDragLeave: (event) => {
        if (hasFiles(event)) setDragDepth((d) => Math.max(0, d - 1));
      },
      onDrop: (event) => {
        if (hasFiles(event)) event.preventDefault();
        setDragDepth(0);
        const dropped = event.dataTransfer?.files;
        if (dropped && dropped.length > 0) add(dropped);
      },
    }),
    [add],
  );

  // Drop the draft's files when the conversation changes: a draft belongs to the one it was started in.
  const shownSession = useRef(sessionId);
  useEffect(() => {
    if (shownSession.current === sessionId) return;
    shownSession.current = sessionId;
    clear();
  }, [sessionId, clear]);

  // Release the local previews when the composer goes away.
  useEffect(
    () => () => {
      for (const f of filesRef.current) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    },
    [],
  );

  const uploading = files.some((f) => f.status === "uploading");
  return useMemo<Attachments>(
    () => ({
      files,
      refusals,
      uploading,
      dragging: dragDepth > 0,
      accept,
      add,
      addItem,
      remove,
      clear,
      settle,
      take,
      consume,
      openFileDialog,
      fileInputRef,
      onPaste,
      dropTarget,
    }),
    [files, refusals, uploading, dragDepth, accept, add, addItem, remove, clear, settle, take, consume, openFileDialog, onPaste, dropTarget],
  );
}

// ============================================================================
// Drawing
// ============================================================================

export interface AttachmentPreviewProps {
  filename: string;
  mediaType: string;
  size?: number;
  /** Where an image's thumbnail is read from. With none, the file draws as a chip. */
  src?: string;
  status?: PendingAttachment["status"];
  /** Why the file was refused, shown on its chip. */
  refusal?: string;
  /** The file couldn't be read: drawn as a chip that says so. */
  unavailable?: boolean;
  onRemove?: () => void;
  /** Opens what the file was made from: its chip's name is then a button. */
  onOpen?: () => void;
  className?: string;
}

/** One file: a thumbnail for an image, a chip (name, type, size) for anything else or an image that can't be read. */
export function AttachmentPreview({ filename, mediaType, size, src, status, refusal, unavailable, onRemove, onOpen, className }: AttachmentPreviewProps) {
  const [failed, setFailed] = useState(false);
  const broken = failed || unavailable === true;
  const image = src !== undefined && !broken && mediaType.startsWith("image/") && status !== "refused";
  const removeButton = onRemove ? (
    <button
      aria-label={`Remove ${filename}`}
      className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      onClick={onRemove}
      type="button"
    >
      <XIcon className="size-3" />
    </button>
  ) : null;
  const busy = status === "uploading" ? <Spinner aria-label="Uploading" className="absolute inset-0 m-auto size-5 text-foreground" /> : null;

  if (image) {
    return (
      <div aria-busy={status === "uploading"} className={cn("relative size-16 shrink-0", className)}>
        <img
          alt={filename}
          className={cn("size-16 rounded-md border border-border object-cover", status === "uploading" && "opacity-60")}
          onError={() => setFailed(true)}
          src={src}
        />
        {busy}
        {removeButton}
      </div>
    );
  }

  const note = refusal ?? (broken ? "Couldn't load" : undefined);
  return (
    <div
      aria-busy={status === "uploading"}
      className={cn(
        "relative flex h-16 max-w-56 shrink-0 items-center gap-2 rounded-md border border-border bg-muted px-3 text-xs",
        note !== undefined && "border-destructive",
        className,
      )}
    >
      <FileIcon className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        {onOpen === undefined ? (
          <p className="truncate font-medium text-foreground">{filename}</p>
        ) : (
          <button
            aria-label={`Open ${filename}`}
            className="block max-w-full truncate font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={onOpen}
            title={filename}
            type="button"
          >
            {filename}
          </button>
        )}
        <p className={cn("truncate", note !== undefined ? "text-destructive" : "text-muted-foreground")}>
          {note ?? [mediaType, size === undefined ? undefined : formatFileSize(size)].filter(Boolean).join(" · ")}
        </p>
      </div>
      {busy}
      {removeButton}
    </div>
  );
}

/** What a file made from one of the app's own items is drawn as: under the item's title, which opens it where `onOpenSource` does. */
export const sourcePreview = (source: FileSource | undefined, onOpenSource?: (source: FileSource) => void): Partial<AttachmentPreviewProps> =>
  source === undefined ? {} : { filename: source.title, mediaType: "", ...(onOpenSource === undefined ? {} : { onOpen: () => onOpenSource(source) }) };

export interface AttachmentStripProps {
  attachments: Attachments;
  className?: string;
}

/**
 * The draft's files above the text, and the refusal lines. The lines sit in a
 * polite live region that is always present, so a screen reader announces each
 * one as it appears.
 */
export function AttachmentStrip({ attachments, className }: AttachmentStripProps) {
  const { files, refusals, remove } = attachments;
  return (
    <div className={cn("flex w-full flex-col gap-1.5", className)}>
      {files.length > 0 && (
        <ul aria-label="Attachments" className="flex flex-wrap gap-2 pt-1.5">
          {files.map((f) => (
            <li key={f.id}>
              <AttachmentPreview
                filename={f.filename}
                mediaType={f.mediaType}
                onRemove={() => remove(f.id)}
                refusal={f.refusal}
                size={f.source !== undefined && f.size === 0 ? undefined : f.size}
                src={f.previewUrl}
                status={f.status}
                {...sourcePreview(f.source)}
              />
            </li>
          ))}
        </ul>
      )}
      <div aria-label="Attachment notices" aria-live="polite" className="text-destructive text-xs empty:hidden" role="status">
        {refusals.map((r, i) => (
          <p key={`${i}-${r.message}`}>{r.message}</p>
        ))}
      </div>
    </div>
  );
}

export interface AttachButtonProps {
  attachments: Attachments;
  className?: string;
  /** What the button shows. Defaults to a + icon. */
  children?: ReactNode;
}

/** The hidden picker `openFileDialog` opens. Render one per composer. */
export function AttachmentFileInput({ attachments, multiple = true }: { attachments: Attachments; multiple?: boolean }) {
  return (
    <input
      accept={attachments.accept}
      aria-label="Upload files"
      className="hidden"
      multiple={multiple}
      onChange={(event) => {
        if (event.currentTarget.files) attachments.add(event.currentTarget.files);
        event.currentTarget.value = "";
      }}
      ref={attachments.fileInputRef}
      tabIndex={-1}
      title="Upload files"
      type="file"
    />
  );
}

/** The + button and the multi-select picker it opens, for a composer without PromptInput. */
export function AttachButton({ attachments, className, children }: AttachButtonProps) {
  return (
    <>
      <AttachmentFileInput attachments={attachments} />
      <button
        aria-label="Attach files"
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring",
          className,
        )}
        onClick={attachments.openFileDialog}
        type="button"
      >
        {children ?? <PlusIcon className="size-4" />}
      </button>
    </>
  );
}
