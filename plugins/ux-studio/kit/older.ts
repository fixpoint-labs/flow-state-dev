/**
 * Bring in the ideas that earlier UX Studios left in run folders, so they can be looked at here. A run folder is where a
 * coding agent drew a set: `<run>/.flow-state/data/harness-manager/ux-studio/<brainstorm>_<hex>/`, with `idea-N.html`,
 * `ideas.json` and any pictures. Each is taken in as a finished set is (`takeIdeas`), and only for a set the user's own
 * brainstorm already lists. The folders are only read.
 */
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Idea } from "../ui/rules";
import { outFolder, pictureIn, takeIdeas } from "./files";
import { readOne } from "./store";

/** What a set's folder is called: its brainstorm's id, an underscore, and what makes it the set's. */
const SET = /^([A-Za-z0-9-]+)_[0-9a-f]{24}$/;
/** How far under the folder named to look for runs, and what is never worth looking in. */
const DEEPEST = 8;
const NOT_RUNS = new Set(["node_modules", ".git", ".pnpm-store"]);

/** A set that was taken in. `ideas` are those its `ideas.json` named, `withoutPicture` the ones still with none. */
export interface Imported {
  readonly brainstorm: string;
  readonly set: string;
  readonly ideas: number;
  readonly withoutPicture: number;
}
export interface Outcome {
  readonly imported: readonly Imported[];
  /** Folders left alone, each with why. */
  readonly skipped: readonly { readonly folder: string; readonly why: string }[];
}

/** The run folders under `folder` that hold sets, by the set they hold. The first found keeps a set that is in several. */
async function findSets(folder: string): Promise<Map<string, string>> {
  const sets = new Map<string, string>();
  const look = async (run: string, depth: number): Promise<void> => {
    const held = await readdir(join(run, outFolder("")), { withFileTypes: true }).catch(() => [] as Dirent[]);
    for (const one of held.sort((a, b) => a.name.localeCompare(b.name))) if (one.isDirectory() && SET.test(one.name) && !sets.has(one.name)) sets.set(one.name, run);
    // A project's own folder can hold sets and have runs under it, so it goes on.
    if (depth === DEEPEST) return;
    const inside = await readdir(run, { withFileTypes: true }).catch(() => [] as Dirent[]);
    for (const one of inside.sort((a, b) => a.name.localeCompare(b.name))) if (one.isDirectory() && !NOT_RUNS.has(one.name)) await look(join(run, one.name), depth + 1);
  };
  await look(folder, 0);
  return sets;
}

/** How many of `ideas` have no picture kept for them: one that came with its own isn't counted, whatever the photograph said. */
async function bare(ctx: BlockContext, set: string, ideas: readonly Idea[]): Promise<number> {
  const pictures = await Promise.all(ideas.map((one) => pictureIn(ctx, set, one.id)));
  return pictures.filter((picture) => picture === null).length;
}

/** Take in every set of the run folders under `folder` that the user's brainstorms list. Nothing under `folder` is changed. */
export async function importOlder(ctx: BlockContext, folder: string): Promise<Outcome> {
  const imported: Imported[] = [];
  const skipped: { folder: string; why: string }[] = [];
  for (const [set, run] of await findSets(folder)) {
    const at = join(run, outFolder(set));
    try {
      const one = await readOne(ctx, SET.exec(set)![1]!);
      const round = one?.rounds.find((each) => each.key === set);
      if (one === undefined) skipped.push({ folder: at, why: "There is no brainstorm of this id here." });
      else if (one.sample) skipped.push({ folder: at, why: "That brainstorm is the sample." });
      else if (round === undefined) skipped.push({ folder: at, why: `"${one.title}" has no such set.` });
      else {
        const ideas = await takeIdeas(ctx, one.id, run, round, one.screens);
        imported.push({ brainstorm: one.id, set, ideas: ideas.length, withoutPicture: await bare(ctx, `${one.id}/${set}`, ideas) });
      }
    } catch (error) {
      // One bad set leaves the others to come in, and is told of.
      skipped.push({ folder: at, why: `It couldn't be taken in: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return { imported, skipped };
}

/** The outcome in words, for whoever asked. */
export function tell(outcome: Outcome): string {
  const { imported, skipped } = outcome;
  if (imported.length === 0 && skipped.length === 0) return "No run folders with UX Studio sets were found there.";
  const ideas = imported.reduce((total, one) => total + one.ideas, 0);
  const bare = imported.reduce((total, one) => total + one.withoutPicture, 0);
  return [
    `Took in ${ideas} ideas from ${imported.length} sets.${bare === 0 ? "" : ` ${bare} have no picture yet: a picture needs Chrome, Edge or Chromium on this computer.`}`,
    ...(skipped.length === 0 ? [] : [`Left ${skipped.length} alone:`, ...skipped.map((one) => `- ${one.folder}: ${one.why}`)]),
  ].join("\n");
}
