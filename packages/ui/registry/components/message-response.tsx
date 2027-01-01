"use client";

/**
 * Markdown, drawn with Streamdown: the renderer chat messages use
 * ({@link MessageResponse}), and {@link MarkdownText} for text a card shows.
 *
 * Streamdown closes an unfinished code fence or emphasis while the text is
 * still streaming. It parses raw HTML in Markdown by default (its `raw` rehype
 * plugin, then sanitized); {@link MarkdownText} drops that plugin, so HTML in
 * the text shows as text and never becomes an element, and allows no image
 * source, so an image the text names is never fetched. Both resolve a
 * relative link against the page's base (`<base href>`), as the browser
 * resolves one, so `./inbox/x` stays under the prefix an app is served at.
 *
 * Both draw `<details>` and `<summary>` as a fold the reader opens
 * (`message-details`), the one piece of HTML {@link MarkdownText} does not
 * show as text.
 */
import type { ComponentProps } from "react";
import { memo, useState } from "react";
import { cn } from "@/lib/utils";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { defaultRehypePlugins, defaultRemarkPlugins, Streamdown } from "streamdown";
import { detailsComponents, foldDetails, spaceDetails } from "./message-details";

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

const streamdownPlugins = { cjk, code, math, mermaid };
const remarkPlugins = [...Object.values(defaultRemarkPlugins), foldDetails];

const { raw: _raw, harden, ...withoutRaw } = defaultRehypePlugins;
const [hardenPlugin, hardenOptions] = harden as Extract<typeof harden, readonly unknown[]>;

/**
 * Streamdown's harden with `overrides`, resolving a relative link against the
 * page's base rather than the origin's root. Read when drawn, since the base
 * is the page's (no document while rendering on a server).
 */
function hardenAtPage(overrides: Record<string, unknown> = {}): typeof harden {
  const defaultOrigin = typeof document === "undefined" ? undefined : document.baseURI;
  return [hardenPlugin, { ...hardenOptions, defaultOrigin, ...overrides }];
}

/**
 * Streamdown's rehype plugins without `raw`, so HTML stays text, and with
 * harden allowing no image source, so an image in the text is never fetched.
 * Sanitize and harden's link rules stay as Streamdown sets them.
 */
function textOnlyHtml(): typeof harden[] {
  return [...Object.values(withoutRaw), hardenAtPage({ allowedImagePrefixes: [], allowDataImages: false })];
}

/**
 * Whether two draws' props would draw the same: every prop but
 * `rehypePlugins` compared by identity. The plugins are built per draw (harden
 * reads the page's base when drawn), so a new array says nothing changed.
 */
function sameDraw(prev: MessageResponseProps, next: MessageResponseProps): boolean {
  const { rehypePlugins: _prevPlugins, ...a } = prev;
  const { rehypePlugins: _nextPlugins, ...b } = next;
  const keys = Object.keys(a) as (keyof typeof a)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

/**
 * A key that changes when `text` is replaced and stays while it only grows.
 * Streamdown redraws a paragraph only when its place in the text moved, so
 * other words of the same length would stay hidden without a new mount.
 */
function useReplacedKey(children: MessageResponseProps["children"]): number {
  const text = typeof children === "string" ? children : "";
  const [last, setLast] = useState({ text, key: 0 });
  if (last.text === text) return last.key;
  const key = text.startsWith(last.text) ? last.key : last.key + 1;
  setLast({ text, key });
  return key;
}

/**
 * Streamdown with the registry's plugins and spacing. Re-renders when its text
 * or any other prop changes, but not for its rehype plugins alone.
 */
export const MessageResponse = memo(
  ({ className, children, components, ...props }: MessageResponseProps) => (
    <Streamdown
      key={useReplacedKey(children)}
      className={cn(
        "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        // Streamdown's inline code has a fixed corner; this one follows --radius-sm.
        "[&_code]:rounded-sm",
        className
      )}
      plugins={streamdownPlugins}
      remarkPlugins={remarkPlugins}
      rehypePlugins={Object.values({ ...defaultRehypePlugins, harden: hardenAtPage() })}
      components={{ ...detailsComponents, ...components }}
      {...props}
    >
      {typeof children === "string" ? spaceDetails(children) : children}
    </Streamdown>
  ),
  sameDraw
);

MessageResponse.displayName = "MessageResponse";

/** What a one-line text keeps: inline Markdown. Anything else is unwrapped to its text. */
const INLINE_ELEMENTS = ["strong", "em", "del", "code", "a"];

/** What a block of it drops: an image, so showing the text never makes the browser load one. */
const NO_IMAGES = ["img"];

/**
 * Compact prose: text at the body size (`text-base`), paragraphs in the body colour, bullets a step
 * quieter, bold words bright, tight spacing, and every heading at the body size, semibold. Inline code
 * is a small chip that wraps anywhere rather than push a card wide.
 */
const COMPACT = cn(
  "text-base leading-relaxed text-muted-foreground [&_[data-streamdown=strong]]:text-foreground",
  "[&_p]:my-1.5 [&_p]:text-base [&_p]:leading-relaxed [&_p]:text-foreground",
  "[&_ol]:my-1.5 [&_ol]:pl-5 [&_ul]:my-1.5 [&_ul]:list-outside [&_ul]:pl-5 [&_li]:my-0.5 [&_li]:pl-0.5",
  "[&_:is(h1,h2,h3,h4,h5,h6)]:mt-3 [&_:is(h1,h2,h3,h4,h5,h6)]:mb-1 [&_:is(h1,h2,h3,h4,h5,h6)]:text-base [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:text-foreground",
  "[&_code]:px-1 [&_code]:py-0 [&_code]:text-xs [&_code]:[overflow-wrap:anywhere] [&_pre]:text-xs"
);

/**
 * Text an agent or a tool wrote, as Markdown, with `<details>` drawn as a fold,
 * all other HTML in it shown as text, and no image loaded. `inline` keeps it to one truncated line: inline Markdown only, and a
 * list item or heading is unwrapped to its text rather than drawn as a block. `compact` draws a
 * block as a card's prose rather than a document: no heading larger than the text around it. What a
 * run, a worker or a tool writes is drawn compact; a chat message keeps its document headings
 * ({@link MessageResponse}).
 */
export function MarkdownText({
  text,
  className,
  inline = false,
  compact = false,
}: {
  text: string;
  className?: string;
  inline?: boolean;
  compact?: boolean;
}) {
  return inline ? (
    <MessageResponse
      className={cn("truncate whitespace-nowrap [&_p]:inline", className)}
      rehypePlugins={textOnlyHtml()}
      allowedElements={INLINE_ELEMENTS}
      unwrapDisallowed
    >
      {text}
    </MessageResponse>
  ) : (
    <MessageResponse
      className={compact ? cn(COMPACT, className) : className}
      rehypePlugins={textOnlyHtml()}
      disallowedElements={NO_IMAGES}
      unwrapDisallowed
    >
      {text}
    </MessageResponse>
  );
}
