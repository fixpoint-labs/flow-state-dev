/** How a brainstorm reads in a line, on its card and in the list beside the page. */
import type { Line } from "./rules";

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const ideas = (line: Line): string => (line.drawing ? "Drawing ideas…" : line.ideas === 0 ? "No ideas yet" : [many(line.ideas, "idea"), ...(line.builds > 0 ? [many(line.builds, "build")] : [])].join(", "));
export const standing = (line: Line): string => [ideas(line), day(line.at), ...(line.sample ? ["Sample"] : [])].join(" · ");

export const newest = (lines: readonly Line[]): Line[] => [...lines].sort((a, b) => b.at - a.at);
