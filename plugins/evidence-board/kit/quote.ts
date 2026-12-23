/** Whether the words Analyst gives as a source's own stand in a file or on a page it opened in this conversation. Says nothing about whether they prove its point. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { Refused } from "../ui/rules";

const file = z.object({ kind: z.literal("read"), path: z.string(), status: z.literal("ok"), content: z.string() });
const page = z.object({ url: z.string(), markdown: z.string(), metadata: z.object({ statusCode: z.number() }) });

/** `text` as its words and numbers alone, so that case, line breaks and Markdown marks make no difference. A number keeps its sign, point and commas: "500" isn't in "1,500", nor "40" in "-40". */
export const bare = (text: string): string => ` ${(text.normalize("NFKC").toLowerCase().match(/[-−]?\d+(?:[.,:]\d+)*|[\p{L}\p{M}]+|[%€$£]/gu) ?? []).join(" ")} `;

/** Where `quote` was found: the file's path or the page's address. @throws {Refused} When nothing opened has it. */
export function whereQuoted(ctx: BlockContext, quote: string): string {
  const wanted = bare(quote);
  if (wanted.trim().split(" ").length < 3) throw new Refused("That quote is too short to find. Copy the whole line or sentence.");
  for (const item of [...ctx.session.items.selectForContext({ itemTypes: ["tool_output"] })].reverse()) {
    if (item.status !== "completed") continue;
    const [own, web] = [file.safeParse(item.payload), page.safeParse(item.payload)];
    if (own.success && bare(own.data.content).includes(wanted)) return own.data.path;
    // A page asked for these very words may only be repeating them.
    if (web.success && web.data.metadata.statusCode < 400 && !bare(web.data.url.replace(/%20|\+/g, " ")).includes(wanted) && bare(web.data.markdown).includes(wanted)) return web.data.url;
  }
  throw new Refused("Those words aren't in any file or page you opened in this conversation. Open it and copy one unbroken piece, or leave the quote empty: the board then shows the evidence as not confirmed.");
}
