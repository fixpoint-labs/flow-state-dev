/** The sample: a made-up app with one set of ideas, drawn the way real ones are. Its pictures come with the plugin. */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Brainstorm } from "../ui/rules";
import { readInside } from "./chrome";
import { sharpest } from "./files";
import { add, readOne } from "./store";

const SAMPLE = "b-sample";
const folder = join(dirname(fileURLToPath(import.meta.url)), "..", "sample");

export const samplePicture = (name: string): Promise<string | null> => sharpest(name, (file) => readInside(folder, file));

export const samplePage = async (name: string): Promise<string | null> => (await readInside(folder, `${name}.works.html`))?.toString("utf8") ?? null;

export async function loadSample(ctx: BlockContext): Promise<Brainstorm> {
  const there = await readOne(ctx, SAMPLE);
  if (there !== undefined) return there;
  const at = Date.now();
  const kept = JSON.parse(await readFile(join(folder, "sample.json"), "utf8")) as Brainstorm;
  const one = { ...kept, given: [], chat: null, archived: false, id: SAMPLE, at, screens: kept.screens.map((screen) => ({ ...screen, at })), rounds: kept.rounds.map((round) => ({ ...round, at, endedAt: at })) };
  await add(ctx, one);
  return one;
}
