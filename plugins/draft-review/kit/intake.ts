/** How text reaches Draft Review from a teammate: a task for this plugin's own teammate, whose one tool copies the text from the task as stored. */
import { defineMixin, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { begin, Refused } from "../ui/rules";
import { addReview, readList, resources, told } from "./store";

/** What this reads of a stored task. */
interface Task {
  readonly title?: string;
  readonly goal: string;
  readonly deps?: readonly string[];
  readonly output?: unknown;
  readonly assignee?: string;
}
type Tasks = { getOptional(id: string): Promise<{ readonly state: Task } | undefined> };

/** The tasks of the conversation that filed the running one. Every value read here was written by the server. */
function filed(ctx: BlockContext): { id: string; tasks: Tasks } {
  const { taskId, filingSessionId } = ctx.session.state as { taskId?: unknown; filingSessionId?: unknown };
  if (typeof taskId !== "string" || typeof filingSessionId !== "string") throw new Refused("Text arrives here as a task. In your own conversation, open Draft Review and paste it.");
  // `<conversation>~<digest>`
  const session = filingSessionId.slice(0, filingSessionId.lastIndexOf("~"));
  return { id: taskId, tasks: (ctx.resources.at({ session }) as unknown as { tasks: Tasks }).tasks };
}

/** A teammate as people read it: `teammates.site-writer` is Site Writer. */
const named = (id = "") => id.slice(id.lastIndexOf(".") + 1).split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

const startReview = handler({
  name: "startDraftReview",
  description: "Start a review of the text this task brought. It takes nothing: the text is copied from the task.",
  inputSchema: z.object({}),
  outputSchema: z.object({ title: z.string().optional(), words: z.number().optional(), refused: z.string().optional() }),
  resources,
  execute: (_input, ctx) =>
    told(async () => {
      const { id, tasks } = filed(ctx);
      const task = (await tasks.getOptional(id))?.state;
      if (task === undefined) throw new Refused("This task is gone.");
      const before = (await Promise.all((task.deps ?? []).map((dep) => tasks.getOptional(dep)))).flatMap((one) => (one === undefined ? [] : [one.state]));
      const results = before.filter((one) => typeof one.output === "string" && one.output.trim() !== "");
      if (before.length > 0 && results.length === 0) throw new Refused("The task it waited for has no text as its result.");
      const text = results.length > 0 ? results.map((one) => one.output as string).join("\n\n") : task.goal;
      const review = begin({ id: `t-${id}`.slice(0, 80), text, title: task.title, by: named(results.at(-1)?.assignee), source: { kind: "task", id } }, Date.now());
      if (!readList(ctx).some((one) => one.id === review.id)) await addReview(ctx, review);
      return { title: review.title, words: text.trim().split(/\s+/).length };
    }),
});

/** Reaches only a teammate whose own file names the tool: this plugin's. */
export const intake = defineMixin({ name: "draftReview", resources, presets: { tools: { tools: [startReview] }, default: ["tools"] } });
