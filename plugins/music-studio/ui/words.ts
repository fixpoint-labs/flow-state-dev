/** Times and numbers in words, and how a song reads in the list. */
import { clock, type Line } from "./rules";

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
export const standing = (line: Line): string =>
  [line.making ? "Making a take…" : line.takes === 0 ? (line.seconds === 0 ? "No plan yet" : "No takes yet") : many(line.takes, "take"), ...(line.seconds === 0 ? [] : [clock(line.seconds)]), line.sample ? "Sample" : day(line.at)].join(" · ");
export const newest = (lines: readonly Line[]): Line[] => [...lines].sort((a, b) => b.at - a.at);
