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

// ── The reach takes a session, and nothing else names one ──────────────────
// @ts-expect-error the target is a session id, never a bare string.
void own.at("chat");
