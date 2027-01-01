"use client";

/**
 * `<details>` and `<summary>` in Markdown, drawn as a fold the reader opens.
 *
 * {@link MessageResponse} gives Streamdown the three pieces here. The text
 * goes through {@link spaceDetails}, which puts each tag in its own block so
 * the Markdown between them is parsed. {@link foldDetails} then turns those
 * tags, and no other HTML, into elements, and {@link detailsComponents} draws
 * them. A fold whose closing tag has not streamed in yet runs to the end of
 * the text.
 */
import { ChevronRightIcon } from "lucide-react";
import { Children, type ComponentProps } from "react";
import { cn } from "@/lib/utils";
import type { Streamdown } from "streamdown";

/** A line that starts a fold, as a list item's first words or on its own. */
const OPENS = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?<details[\s>]/i;
/** A fold's tags, and the inline code they may be named in, which is left alone. */
const TAGS = /(`+)[^`]+\1|<(\/?)(details|summary)(?:\s[^>]*)?>/gi;
const FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})(.*)$/;

/**
 * The text with a blank line around each `<details>`, `</details>` and
 * `<summary>…</summary>`, since Markdown that touches an HTML tag is not
 * parsed. Code blocks, and tags outside a fold, stay as written.
 */
export function spaceDetails(written: string): string {
  // The first character of a tag still streaming in. Streamdown holds the rest of one back itself.
  if (!/<details[\s>]/i.test(written)) return written.replace(/(^|\n)[ \t]*<$/, "$1");
  const text = written.replace(/<$/, "");
  let fence: string | undefined;
  /** The indent of each open fold, which its other tags take: one indented further would be a code block. */
  const indents: string[] = [];
  return text
    .split("\n")
    .map((line) => {
      const [, ticks, info] = FENCE.exec(line) ?? [];
      if (fence !== undefined) {
        if (ticks?.startsWith(fence) && info?.trim() === "") fence = undefined;
        return line;
      }
      if (ticks !== undefined) {
        fence = ticks;
        return line;
      }
      if (indents.length === 0 && !OPENS.test(line)) return line;
      const spaced = line.replace(TAGS, (tag: string, _ticks: string | undefined, close: string | undefined, name: string | undefined, at: number) => {
        if (name === undefined) return tag;
        const before = line.slice(0, at);
        const starts = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?$/.test(before);
        if (name.toLowerCase() === "summary") {
          const indent = indents.at(-1) ?? "";
          return close === "/" ? `${tag}\n\n${indent}` : `\n\n${indent}${tag}`;
        }
        if (close === "/") {
          const indent = indents.pop() ?? "";
          return `\n\n${indent}${tag}\n\n${indents.at(-1) ?? indent}`;
        }
        const indent = starts ? before.replace(/\S/g, " ") : (indents.at(-1) ?? "");
        indents.push(indent);
        return starts ? `${tag}\n\n${indent}` : `\n\n${indent}${tag}\n\n${indent}`;
      });
      // A fold on a line of its own starts a block: what is above it may be a paragraph.
      return /^\s*<details/i.test(spaced) ? `\n${spaced}` : spaced;
    })
    .join("\n");
}

/** What of a Markdown tree {@link foldDetails} reads and writes. */
type Node = { type: string; value?: string; children?: Node[]; data?: { hName: string; hProperties?: Record<string, unknown> } };

/** The blocks that hold blocks. A paragraph's own HTML is words in a sentence, never a fold. */
const HOLDS_BLOCKS = new Set(["root", "blockquote", "list", "listItem"]);

/** The HTML a summary is often written with, as the Markdown it stands for. */
const asMarkdown = (html: string) =>
  html
    .replace(/<\/?(?:b|strong)>/gi, "**")
    .replace(/<\/?(?:i|em)>/gi, "*")
    .replace(/<\/?code>/gi, "`")
    .replace(/<\/?h[1-6]>/gi, "")
    .trim();

/** A remark plugin: the tags {@link spaceDetails} spaced, as elements holding what is between them. */
export function foldDetails(this: unknown) {
  const processor = this as { parse: (text: string) => unknown };
  const summaryOf = (text: string): Node => {
    const [first] = (processor.parse(asMarkdown(text)) as Node).children ?? [];
    return { type: "summary", data: { hName: "summary" }, children: first?.type === "paragraph" ? first.children : [{ type: "text", value: text }] };
  };
  const fold = (parent: Node) => {
    const kept: Node[] = [];
    /** The folds still open, each with the list its blocks go in. */
    const open: { details: Node; summary?: Node; body: Node[] }[] = [];
    /** Put the innermost open fold together: its summary, or a plain one, then its body. */
    const close = () => {
      const { details, summary, body } = open.pop()!;
      if (summary === undefined && body.length === 0) return;
      details.children = [summary ?? summaryOf("Details"), { type: "detailsBody", data: { hName: "div" }, children: body }];
    };
    for (const child of parent.children ?? []) {
      const at = open.at(-1);
      const html = child.type === "html" ? (child.value ?? "").trim() : "";
      const opens = /^<details(\s[^>]*)?>$/i.exec(html);
      const summary = /^<summary(?:\s[^>]*)?>([\s\S]*?)(?:<\/summary>)?$/i.exec(html);
      if (opens !== null) {
        const details: Node = { type: "details", data: { hName: "details", hProperties: { open: /\sopen\b/i.test(opens[1] ?? "") } }, children: [] };
        (at?.body ?? kept).push(details);
        open.push({ details, body: [] });
      } else if (at !== undefined && /^<\/details>$/i.test(html)) {
        close();
      } else if (at !== undefined && at.summary === undefined && summary !== null) {
        at.summary = summaryOf(summary[1]!);
      } else {
        if (HOLDS_BLOCKS.has(child.type)) fold(child);
        (at?.body ?? kept).push(child);
      }
    }
    while (open.length > 0) close();
    parent.children = kept;
  };
  return (tree: unknown) => fold(tree as Node);
}

/** A fold: its summary on one line, and what is under it in the same box once opened. One with nothing in it yet draws nothing. */
export const detailsComponents: NonNullable<ComponentProps<typeof Streamdown>["components"]> = {
  details: ({ children, open }) =>
    Children.count(children) === 0 ? null : (
      <details
        open={open}
        data-part="details"
        className={cn(
          "my-3 rounded-lg border border-border",
          "[&[open]>summary]:text-foreground [&[open]>summary>span>svg]:rotate-90",
          "[&>div]:px-3.5 [&>div]:pt-0.5 [&>div]:pb-3.5 [&>div>:first-child]:mt-0 [&>div>:last-child]:mb-0"
        )}
      >
        {children}
      </details>
    ),
  summary: ({ children }) => (
    <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground outline-none transition-colors select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
      <span aria-hidden className="flex h-[1lh] shrink-0 items-center">
        <ChevronRightIcon className="size-3.5 transition-transform" />
      </span>
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </summary>
  ),
};
