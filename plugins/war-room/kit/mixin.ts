/** What Tracer, Digger and Lookout can do in a room, each to its own theory only. None can call the cause: that is the user's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, freshId, LONGEST, Refused, type Room, roomOfTask, type Rooms, theoryId } from "../ui/rules";
import { change, type Planned, readRooms, resources } from "./store";

const answer = z.object({ said: z.string() });
const NAMES: Readonly<Record<string, string>> = { tracer: "Tracer", digger: "Digger", lookout: "Lookout" };

/** The theory a turn is about. Teammates' server wrote all of it on the conversation; none of it is the model's to say. */
export type Post = { readonly theory: string; readonly text: string; readonly by: string; readonly desk: string };
export function postOf(ctx: BlockContext): Post | undefined {
  const { workerId, taskId, taskTitle, filingSessionId } = (ctx.session?.state ?? {}) as Record<string, unknown>;
  const by = typeof workerId === "string" ? NAMES[/\.war-room-(\w+)$/.exec(workerId)?.[1] ?? ""] : undefined;
  if (by === undefined || typeof taskId !== "string" || typeof filingSessionId !== "string") return undefined;
  // The filing conversation's id, then "~" and a digest.
  return { theory: theoryId(taskId), text: typeof taskTitle === "string" ? taskTitle : "A theory", by, desk: filingSessionId.replace(/~[^~]*$/, "") };
}

/** The room as a teammate reads it. */
export function roomInWords(room: Room, mine: string): string {
  const name = (id: string | null) => room.theories.find((one) => one.id === id)?.text ?? "";
  const stands = { open: "open", out: "ruled out", holds: "holds" } as const;
  return [
    `Broken: ${room.broken}`,
    ...room.theories.map((one) => `${one.id === mine ? "Your theory" : `${one.by}'s theory`} (${stands[one.verdict]}): ${one.text}${one.why === "" ? "" : ` Because: ${one.why}`}${one.lead === undefined ? "" : ` Points to: ${one.lead}`}`),
    "What is known so far:",
    ...room.log
      .filter((entry) => entry.kind === "finding" || entry.kind === "note")
      .map((entry) => (entry.kind === "note" ? `- The user says: ${entry.text}` : `- ${entry.by}, on “${name(entry.theory)}”: ${entry.text} (${entry.source})`)),
  ].join("\n");
}

const NOT_HERE = "You have no theory in a war room. Ask Chief of Staff to give you one as a task.";
const say = async (ctx: BlockContext, plan: (post: Post, now: Rooms) => readonly Planned[], done: (rooms: Rooms, post: Post) => string) => {
  const post = postOf(ctx);
  if (post === undefined) return { said: `Not done. ${NOT_HERE}` };
  const { rooms, refused } = await change(ctx, post.by, (now) => plan(post, now));
  return { said: refused === undefined ? done(rooms, post) : `Not done. ${refused}` };
};
/** `act` on the room that has this theory, taking the theory first when the room doesn't have it yet. */
const inMyRoom = (post: Post, now: Rooms, act?: Act): readonly Planned[] => {
  const room = roomOfTask(now, post.theory, post.desk);
  if (room === undefined) throw new Refused("There is no room yet. Call `readWarRoom` first.");
  return [{ room: room.id, act: takeUp(post) }, ...(act === undefined ? [] : [{ room: room.id, act }])];
};
const takeUp = (post: Post): Act => ({ do: "take", key: freshId("e"), theory: post.theory, text: post.text });

const readWarRoom = handler({
  name: "readWarRoom",
  description: "Read the war room your task belongs to: what is broken, every theory, and everything found or said so far. Call it first.",
  inputSchema: z.object({ broken: z.string().describe(`What is broken, in the user's words as your task gives them, at most ${LONGEST.broken} characters. It opens the room when nobody has yet.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    say(
      ctx,
      (post, now) => {
        if (roomOfTask(now, post.theory, post.desk) !== undefined) return inMyRoom(post, now);
        // The conversation of a room the user opened and has since deleted.
        if (post.desk.startsWith("war-room-")) throw new Refused("That room was deleted. There is nothing left to do.");
        // Told to Chief of Staff in its own conversation: the first teammate in opens the room.
        const room = freshId("r");
        return [
          { room, act: { do: "open", key: freshId("e"), broken: input.broken, desk: post.desk, own: false }, by: "Chief of Staff" },
          { room, act: takeUp(post) },
        ];
      },
      (rooms, post) => roomInWords(roomOfTask(rooms, post.theory, post.desk)!, post.theory),
    ),
});

const logFinding = handler({
  name: "logFinding",
  description: "Put one fact you found on the war room's timeline, with where you found it. It bears on your own theory.",
  inputSchema: z.object({
    text: z.string().describe(`One fact, in plain words, at most ${LONGEST.finding} characters.`),
    source: z.string().describe("Where it comes from: the page's full address, the file's path and line, or “You told me”."),
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    say(
      ctx,
      (post, now) => inMyRoom(post, now, { do: "find", key: freshId("e"), theory: post.theory, ...input }),
      () => "It's on the timeline.",
    ),
});

const settleTheory = handler({
  name: "settleTheory",
  description: "Say what became of your own theory, after you logged the finding that decides it. Having found nothing doesn't settle a theory.",
  inputSchema: z.object({
    verdict: z.enum(["ruled out", "holds"]).describe("ruled out: a finding shows it can't be the cause. holds: the findings explain what is broken."),
    why: z.string().describe(`The reason, one plain sentence, at most ${LONGEST.why} characters.`),
    instead: z.string().describe(`When you rule it out and your findings show what did break it: that cause as a short statement in everyday words, at most ${LONGEST.lead} characters. Otherwise empty.`),
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    say(
      ctx,
      (post, now) => inMyRoom(post, now, { do: "settle", key: freshId("e"), theory: post.theory, verdict: input.verdict === "holds" ? "holds" : "out", why: input.why, lead: input.instead }),
      () => (input.verdict === "holds" ? "Marked as holding. The user decides whether it is the cause." : "The theory is struck out."),
    ),
});

export const mixin = defineMixin({
  name: "warRoom",
  resources,
  presets: {
    tools: { tools: [readWarRoom, logFinding, settleTheory] },
    default: ["tools"],
  },
});

/** A teammate starts on its theory: the room takes it up before the first word. With no room yet, `readWarRoom` opens one. */
export const onStarted = handler({
  name: "war-room-started",
  inputSchema: z.unknown(),
  outputSchema: z.object({}),
  resources,
  execute: async (_input, ctx) => {
    const post = postOf(ctx);
    if (post !== undefined) {
      await change(ctx, post.by, (now) => {
        const room = roomOfTask(now, post.theory, post.desk);
        return room === undefined || room.closedAt !== null ? [] : [{ room: room.id, act: takeUp(post) }];
      });
    }
    return {};
  },
});

/** A teammate's work ended, with or without a verdict. */
export const onSettled = handler({
  name: "war-room-settled",
  inputSchema: z.unknown(),
  outputSchema: z.object({}),
  resources,
  execute: async (input, ctx) => {
    const { notice } = (input ?? {}) as { notice?: { taskId?: unknown; ending?: unknown } };
    if (typeof notice?.taskId !== "string" || notice.ending === "retried") return {};
    const theory = theoryId(notice.taskId);
    const room = readRooms(ctx).rooms.find((one) => one.theories.some((it) => it.id === theory));
    if (room !== undefined) await change(ctx, "", () => [{ room: room.id, act: { do: "ended", theory } }]);
    return {};
  },
});
