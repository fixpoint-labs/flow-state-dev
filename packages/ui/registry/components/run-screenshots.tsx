"use client";

/**
 * A coding run's screenshots, before and after: the screens the run changed,
 * taken by the project's own screenshot command at the run's base and its
 * head, and kept in the user's files. Plain props, the shape harness-manager's
 * `reviewDetail` reads as `screenshots`, so an app never spells the stop's
 * field names.
 *
 * `ScreenshotPair` draws one screen as two images, Before and After, each a
 * link to the image full size. `RunScreenshots` draws a run's screens, the
 * changed ones first: all of them, or with `changedOnly` and `limit` the first
 * changed ones and "+N more" (a review's feed card draws one). A capture that
 * kept nothing draws one muted line, "No screenshots: <why>".
 *
 * Images are read through the server's read route: by address
 * (`attachmentReadUrl`, under `readBase`), or with `readImage` where a plain
 * `<img>` request can't authenticate.
 */

import { attachmentReadUrl } from "./attachments";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";

/** One screen, before and after: references (`fsd-blob:…`) to the kept images, `null` on the side it is missing from. */
export interface RunScreenshot {
  name: string;
  change: "changed" | "unchanged" | "added" | "removed";
  before: string | null;
  after: string | null;
}

/** A run's screenshots: the screens, changed ones first; how many were left out; why there are none, when there are none. */
export interface RunScreenshotList {
  screens: RunScreenshot[];
  leftOut: number;
  problem: string | null;
}

/** Reads a kept image's bytes, for a host whose `<img>` request can't authenticate. */
export type ReadScreenshot = (ref: string, url: string) => Promise<Blob>;

/** How to reach the images: the API's mount, and a reader where an `<img>` can't authenticate. */
export interface ScreenshotSource {
  readBase?: string;
  readImage?: ReadScreenshot;
}

const CHANGE_WORDS: Record<RunScreenshot["change"], string> = {
  changed: "changed",
  unchanged: "unchanged",
  added: "new screen",
  removed: "removed",
};

/** The address an image is drawn from: the read route, or an object URL of what `readImage` read. `undefined` while it reads; `null` when it can't. */
function useImageSrc(ref: string | null, { readBase, readImage }: ScreenshotSource): string | undefined | null {
  const url = ref === null ? undefined : attachmentReadUrl(ref, readBase);
  const [read, setRead] = useState<{ url: string; src: string | null } | undefined>(undefined);
  useEffect(() => {
    if (readImage === undefined || url === undefined || ref === null) return;
    let live = true;
    let objectUrl: string | undefined;
    readImage(ref, url).then(
      (blob) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setRead({ url, src: objectUrl });
      },
      () => live && setRead({ url, src: null }),
    );
    return () => {
      live = false;
      if (objectUrl !== undefined) URL.revokeObjectURL(objectUrl);
    };
    // `readImage` is a reader: a new one each render reads the same bytes, so only the address re-reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ref]);
  if (url === undefined) return null;
  if (readImage === undefined) return url;
  return read?.url === url ? read.src : undefined;
}

/** One side of a pair: the image, a link to it full size; or a box saying why there is none. */
function Side({ label, name, imageRef, source }: { label: "Before" | "After"; name: string; imageRef: string | null; source: ScreenshotSource }) {
  const src = useImageSrc(imageRef, source);
  const [broken, setBroken] = useState(false);
  const missing = imageRef === null ? (label === "Before" ? "Not on the base" : "Not on the head") : src === null || broken ? "Couldn't load" : undefined;
  return (
    <figure data-screenshot-side={label.toLowerCase()} className="flex min-w-0 flex-1 flex-col gap-1">
      <figcaption className="text-xs font-medium text-muted-foreground">{label}</figcaption>
      {missing !== undefined ? (
        <div className="flex aspect-[4/3] items-center justify-center rounded-md border border-dashed border-border bg-muted px-2 text-center text-xs text-muted-foreground">
          {missing}
        </div>
      ) : typeof src !== "string" ? (
        <div role="status" aria-label={`Loading ${name}, ${label.toLowerCase()}`} className="aspect-[4/3] animate-pulse rounded-md border border-border bg-muted" />
      ) : (
        <a href={src} target="_blank" rel="noreferrer" title={`${name}, ${label.toLowerCase()}: open full size`} className="block rounded-md focus-visible:outline-2 focus-visible:outline-ring">
          <img
            alt={`${name}, ${label.toLowerCase()}`}
            src={src}
            onError={() => setBroken(true)}
            className="aspect-[4/3] w-full rounded-md border border-border bg-muted object-cover object-top"
          />
        </a>
      )}
    </figure>
  );
}

export interface ScreenshotPairProps extends ScreenshotSource {
  screen: RunScreenshot;
  className?: string;
}

/** One screen as two images, Before and After, its name and how it changed above them. */
export function ScreenshotPair({ screen, readBase, readImage, className }: ScreenshotPairProps) {
  const source = { ...(readBase !== undefined ? { readBase } : {}), ...(readImage !== undefined ? { readImage } : {}) };
  return (
    <div data-screenshot-pair={screen.name} data-change={screen.change} className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <p className="text-sm">
        <span className="font-medium text-foreground">{screen.name}</span>
        <span className="text-muted-foreground"> · {CHANGE_WORDS[screen.change]}</span>
      </p>
      <div className="flex gap-2">
        <Side label="Before" name={screen.name} imageRef={screen.before} source={source} />
        <Side label="After" name={screen.name} imageRef={screen.after} source={source} />
      </div>
    </div>
  );
}

export interface RunScreenshotsProps extends ScreenshotSource {
  screenshots: RunScreenshotList | null | undefined;
  /** Draw only the changed screens (changed, new or removed). Default false: every screen. */
  changedOnly?: boolean;
  /** Draw at most this many, and say how many more there are. Default: all. */
  limit?: number;
  className?: string;
}

/**
 * A run's screenshots: each screen as a {@link ScreenshotPair}, or the line
 * saying why there are none. Nothing when the run took none, or when
 * `changedOnly` finds no changed screen.
 */
export function RunScreenshots({ screenshots, changedOnly = false, limit, readBase, readImage, className }: RunScreenshotsProps) {
  if (screenshots == null) return null;
  if (screenshots.screens.length === 0) {
    return screenshots.problem === null ? null : (
      <p data-screenshots-problem className={cn("text-xs text-muted-foreground", className)}>
        No screenshots: {screenshots.problem}
      </p>
    );
  }
  const screens = changedOnly ? screenshots.screens.filter((screen) => screen.change !== "unchanged") : screenshots.screens;
  if (screens.length === 0) return null;
  const shown = limit === undefined ? screens : screens.slice(0, limit);
  const more = screens.length - shown.length;
  const source = { ...(readBase !== undefined ? { readBase } : {}), ...(readImage !== undefined ? { readImage } : {}) };
  return (
    <div data-run-screenshots className={cn("flex min-w-0 flex-col gap-3", className)}>
      {shown.map((screen) => (
        <ScreenshotPair key={screen.name} screen={screen} {...source} />
      ))}
      {more > 0 ? <p data-screenshots-more className="text-xs text-muted-foreground">+{more} more</p> : null}
      {screenshots.leftOut > 0 && !changedOnly ? (
        <p className="text-xs text-muted-foreground">{`${screenshots.leftOut} more screen${screenshots.leftOut === 1 ? " wasn't" : "s weren't"} kept`}</p>
      ) : null}
    </div>
  );
}
