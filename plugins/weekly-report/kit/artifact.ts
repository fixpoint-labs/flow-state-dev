/**
 * A finished report as an artifact, when the Artifacts plugin is there: it keeps the versions, and the user can export
 * it or ask for a change. The page here always shows the report as it was counted, whatever becomes of the artifact.
 */
import { dispatcher, handler, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { asFile } from "../ui/file";
import { isPartWeek } from "../ui/rules";
import { moment, weekDates } from "../ui/words";
import { linkArtifact, readReport, resources, weekSchema } from "./store";

const whichSchema = z.object({ repository: z.string().max(200), week: weekSchema });
const sharedSchema = z.object({ artifact: z.string().optional(), refused: z.string().optional() });
/** What Artifacts' own `save` takes. */
const saveSchema = z.object({ artifact: z.string().optional(), title: z.string(), kind: z.literal("app"), content: z.string(), note: z.string(), by: z.string() });
/** What it answers. `gone`: the artifact was deleted. */
const savedSchema = z.object({ ok: z.boolean(), id: z.string().optional(), said: z.string().optional(), code: z.string().optional() });

const FAILED = "Artifacts didn’t take the report. If it is an older version, import the newest one and try again.";

const prepare = handler({
  name: "prepare",
  inputSchema: whichSchema.extend({ anew: z.boolean().default(false) }),
  outputSchema: saveSchema,
  resources,
  execute: async ({ repository, week, anew }, ctx) => {
    const report = await readReport(ctx, repository, week);
    if (report === null) throw new Error("There is no report for that week.");
    return {
      ...(anew || report.artifact === null ? {} : { artifact: report.artifact }),
      title: `Weekly report, ${report.repository.split("/")[1]}, ${weekDates(week)}`,
      kind: "app" as const,
      content: asFile(report),
      note: `${isPartWeek(report) ? "The week up to" : "Read"} ${moment(report.at)}`,
      by: "Weekly Report",
    };
  },
});
/** Runs `save` in Artifacts' own flow and waits for its answer, also with no window open. */
const save = dispatcher({ name: "saveArtifact", flowKind: "artifacts", action: "save", inputSchema: saveSchema, session: { key: () => "weekly-report" }, wait: true });
const answer = (ended: unknown) => savedSchema.safeParse((ended as { output?: unknown } | null)?.output).data ?? { ok: false };
const unsaved = handler({ name: "unsaved", inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const send = sequencer({ name: "send", inputSchema: saveSchema }).step(save.rescue([{ block: unsaved }])).map(answer);
/** An artifact the user deleted is made anew. */
const sendAnew = sequencer({ name: "sendAnew", inputSchema: whichSchema })
  .map((which: z.infer<typeof whichSchema>) => ({ ...which, anew: true }))
  .step(prepare)
  .step(send);
const deliver = sequencer({ name: "deliver", inputSchema: saveSchema })
  .step(send)
  // The parent is `share`, whose input says which report it is.
  .stepIf((said) => said.code === "gone", (_said: unknown, ctx: unknown) => (ctx as { parent: { input: z.infer<typeof whichSchema> } }).parent.input, sendAnew);

const link = handler({
  name: "link",
  inputSchema: savedSchema,
  outputSchema: sharedSchema,
  parentInputSchema: whichSchema,
  resources,
  execute: async (saved, ctx) => {
    if (!saved.ok || saved.id === undefined) return { refused: saved.said ?? FAILED };
    const { repository, week } = ctx.parent!.input;
    await linkArtifact(ctx as never, repository, week, saved.id);
    return { artifact: saved.id };
  },
});
export const share = sequencer({ name: "share", inputSchema: whichSchema }).step(prepare).step(deliver).step(link);
