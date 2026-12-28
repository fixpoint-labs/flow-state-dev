/** What other plugins can add: a kind of artifact (`artifacts.kinds`), or a panel beside one (`artifacts.beside`). */
import { slot } from "@flow-state-dev/core";
import { uiSlotValueWith } from "@flow-state-dev/app/kit";
import { z } from "zod";
import { BUILT_IN, type KindFacts } from "../ui/rules";

/**
 * One more kind, keyed by its id. `entry` default-exports the component that draws it, with
 * `{ content, title, version, onProblem }`. `about` tells a teammate how to write one.
 */
export const kindsSlot = slot.keyed(
  uiSlotValueWith({ title: z.string().min(1), plural: z.string().optional(), extension: z.string().regex(/^\w{1,10}$/), mime: z.string().default("text/plain"), about: z.string().min(1).max(1_000) }),
);

/**
 * A panel beside an open artifact, under "Ask for a change". `entry` default-exports a component with
 * the `BesideProps` of `ui/beside.tsx`. `kind` is the kind it is for; without it, every kind.
 */
export const besideSlot = slot.keyed(uiSlotValueWith({ title: z.string().min(1), kind: z.string().optional() }));

type Filled = Readonly<Record<string, Omit<KindFacts, "id" | "plural"> & { plural?: string }>>;
/** Every kind there is. A built-in one can't be replaced. */
export function allKinds(filled: Filled): readonly KindFacts[] {
  const added = Object.entries(filled).map(([id, { title, plural = `${title}s`, extension, mime, about }]) => ({ id, title, plural, extension, mime, about }));
  const taken = added.find((one) => BUILT_IN.some((kind) => kind.id === one.id));
  if (taken !== undefined) throw new Error(`artifacts: "${taken.id}" is a built-in kind. Give yours another id.`);
  return [...BUILT_IN, ...added];
}
