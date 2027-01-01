/** Times in words, and how a brainstorm reads in a line, on its card and in the list beside the page. */
import type { Line } from "./rules";

export const time = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const since = (ms: number) => {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return `${Math.floor(Math.max(0, ms) / 1_000)} s`;
  if (minutes < 120) return `${minutes} min`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)} hours` : `${Math.floor(minutes / 1_440)} days`;
};
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const ideas = (line: Line): string => (line.drawing ? "Drawing ideas…" : line.ideas === 0 ? "No ideas yet" : [many(line.ideas, "idea"), ...(line.builds > 0 ? [many(line.builds, "build")] : [])].join(", "));
export const standing = (line: Line): string => [ideas(line), day(line.at), ...(line.sample ? ["Sample"] : [])].join(" · ");

/** The lines in the archive, or those that aren't, newest first. */
export const newest = (lines: readonly Line[], archived = false): Line[] => lines.filter((line) => (line.archived ?? false) === archived).sort((a, b) => b.at - a.at);
