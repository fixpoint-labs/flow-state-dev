/** Findings as comments on GitHub: which lines of the change each can stand on, and the request that posts them. */
import { createHash } from "node:crypto";
import type { Draft, Finding, Run } from "../ui/rules";
import { commentMarkdown, postMarkdown } from "../ui/words";
import { type Changed, rowsIn } from "./change";

/** A place on the change as GitHub's REST API takes it. */
interface Spot {
  readonly line: number;
  readonly side: "LEFT" | "RIGHT";
  readonly start_line?: number;
  readonly start_side?: "LEFT" | "RIGHT";
}
/**
 * The lines of the patch that `finding` quotes, or null: GitHub takes no comment outside the patch, or over two of its
 * hunks. In a version newer than the reviewed one (`newer`), the quote has to be there exactly once.
 */
export function spotOf(patch: string | undefined, { quote, line }: Pick<Finding, "quote" | "line">, newer: boolean): Spot | null {
  const rows = rowsIn(patch ?? "").filter((row) => row.text.trim() !== "");
  const wanted = quote.split("\n").filter((text) => text.trim() !== "");
  // A long quote was cut short, in the middle of its last line.
  const is = (text: string | undefined, by: number) => text === wanted[by] || (quote.length >= 900 && by === wanted.length - 1 && text?.startsWith(wanted[by]!) === true);
  const starts = rows.flatMap((row, at) => ((newer || row.line === line) && wanted.every((_text, by) => is(rows[at + by]?.text, by)) ? [at] : []));
  if (wanted.length === 0 || starts.length === 0 || (newer && starts.length > 1)) return null;
  const found = rows.slice(starts[0]!, starts[0]! + wanted.length);
  if (found.some((row) => row.hunk !== found[0]!.hunk)) return null;
  const kept = found.filter((row) => row.mark !== "-").map((row) => row.line);
  const [side, lines] = kept.length > 0 ? (["RIGHT", kept] as const) : (["LEFT", found.map((row) => row.old)] as const);
  const [from, to] = [lines[0]!, lines.at(-1)!];
  return { line: to, side, ...(from < to ? { start_line: from, start_side: side } : {}) };
}

/** One finding with a line goes as a comment on it, anything else as one review. A review from here only comments: it never approves or asks for changes. */
export function draftOf(repository: string, run: Run, chosen: readonly Finding[], now: { readonly head: string; readonly files: readonly Changed[] }): Omit<Draft, "as"> & { readonly to: "comments" | "reviews"; readonly payload: unknown; readonly long: boolean } {
  const newer = now.head !== run.head;
  const placed = chosen.map((finding) => ({ finding, spot: spotOf(now.files.find((file) => file.filename === finding.path)?.patch, finding, newer) }));
  const comments = placed.flatMap(({ finding, spot }) => (spot === null ? [] : [{ path: finding.path, body: commentMarkdown(finding), ...spot }]));
  const alone = chosen.length === 1 && comments.length === 1;
  const body = alone ? "" : postMarkdown(run, repository, chosen.length, placed.filter(({ spot }) => spot === null).map(({ finding }) => finding), newer);
  const payload = alone ? { commit_id: now.head, ...comments[0]! } : { commit_id: now.head, event: "COMMENT", body, comments };
  return {
    to: alone ? "comments" : "reviews",
    payload,
    key: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
    body,
    comments: comments.map((one) => ({ path: one.path, from: one.start_line ?? one.line, to: one.line, before: one.side === "LEFT", body: one.body })),
    long: body.length > 60_000,
  };
}
