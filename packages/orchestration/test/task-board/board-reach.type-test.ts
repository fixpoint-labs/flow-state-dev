/**
 * Type-level test: only a board on a durable, session-scoped collection
 * offers `.at({ session })` and `.acrossSessions()` on its capability.
 *
 * A board kept per session has another session's board where
 * `ctx.resources.at` reads it, under the owner check. A user- or org-scoped
 * board has one board for the owner, a request or sequencer board lives in one
 * run, and a factory's rows are wherever the factory keeps them: none has
 * another session's board to name, so the methods are a compile error there,
 * not a runtime surprise. If any of them gains the methods, a
 * `@ts-expect-error` below reports "unused" and typecheck fails. The runtime
 * half is `board-reach.test.ts`.
 */
import type { DefinedCapability } from "@flow-state-dev/core";
import type { TaskCollectionRef } from "../../src/tasks";
import { defineTaskCollection } from "../../src/tasks";
import { taskBoard } from "../../src/task-board";

/** What `ctx.cap.<name>` reads for a board's capability. */
type AccessorOf<T> = T extends DefinedCapability<string, infer TFns> ? TFns : never;

const sessionBoard = taskBoard({ name: "work", collection: defineTaskCollection({ id: "work", scope: "session" }), workers: {} });
const userBoard = taskBoard({ name: "mine", collection: defineTaskCollection({ id: "mine", scope: "user" }), workers: {} });
const requestBoard = taskBoard({ name: "inline", workers: {} });
const factoryBoard = taskBoard({ name: "ext", collection: (_ctx) => ({}) as TaskCollectionRef, workers: {} });

declare const own: AccessorOf<typeof sessionBoard.capability>;
declare const user: AccessorOf<typeof userBoard.capability>;
declare const request: AccessorOf<typeof requestBoard.capability>;
declare const factory: AccessorOf<typeof factoryBoard.capability>;

// ── A session-scoped board reaches another session's board ──────────────────
void own.at({ session: "chat" }).createTask({ goal: "export the CSV" });
void own.at({ session: "chat" }).getTask("t1");
void own.acrossSessions().list({ where: { taskId: "t1" } });

// ── No other board does ─────────────────────────────────────────────────────
// @ts-expect-error a user-scoped board is one board for the owner: no session to name.
void user.at({ session: "chat" });
// @ts-expect-error a user-scoped board is not read across sessions.
void user.acrossSessions();
// @ts-expect-error a request board lives in one run.
void request.at({ session: "chat" });
// @ts-expect-error a factory's rows are wherever the factory keeps them.
void factory.at({ session: "chat" });
// @ts-expect-error a factory board is not read across sessions.
void factory.acrossSessions();
const lineageBoard = taskBoard({
  name: "lineage",
  collection: defineTaskCollection({ id: "lineage", scope: "session", sharedToLineage: true }),
  workers: {},
});
declare const lineage: AccessorOf<typeof lineageBoard.capability>;
// @ts-expect-error a board shared to a lineage is one board for the lineage: no session to name.
void lineage.at({ session: "chat" });
// @ts-expect-error a board shared to a lineage is not read across sessions: its rows aren't kept per session.
void lineage.acrossSessions();
// @ts-expect-error a board shared to a lineage names no task's session.
void lineage.task();

// ── The reach takes a session, and nothing else names one ──────────────────
// @ts-expect-error the target is a session id, never a bare string.
void own.at("chat");

// ── Explicit payload generics keep the reach when they name the collection ──
// TypeScript infers no type argument once any is written, so `taskBoard<In, Out>(…)`
// can't see the collection's scope: name the collection's type after the board's name.
const typedLedger = defineTaskCollection({ id: "typed", scope: "session" });
const typedBoard = taskBoard<{ csv: string }, { count: number }, "typed", typeof typedLedger>({
  name: "typed",
  collection: typedLedger,
  workers: {},
});
declare const typed: AccessorOf<typeof typedBoard.capability>;
void typed.at({ session: "chat" }).createTask({ goal: "export", input: { csv: "a.csv" } });
void typed.acrossSessions().list();
// @ts-expect-error the payload type still checks through the reach.
void typed.at({ session: "chat" }).createTask({ goal: "export", input: { csv: 1 } });
const typedUserLedger = defineTaskCollection({ id: "typed-user", scope: "user" });
const typedUserBoard = taskBoard<{ csv: string }, { count: number }, "typed-user", typeof typedUserLedger>({
  name: "typed-user",
  collection: typedUserLedger,
  workers: {},
});
declare const typedUser: AccessorOf<typeof typedUserBoard.capability>;
// @ts-expect-error a user-scoped board, typed explicitly, still has no session to name.
void typedUser.at({ session: "chat" });
const typedFactoryBoard = taskBoard<{ csv: string }, { count: number }>({
  name: "typed-ext",
  collection: (_ctx) => ({}) as TaskCollectionRef<{ csv: string }, { count: number }>,
  workers: {},
});
declare const typedFactory: AccessorOf<typeof typedFactoryBoard.capability>;
// @ts-expect-error a factory board, typed explicitly, still has no session to name.
void typedFactory.at({ session: "chat" });
