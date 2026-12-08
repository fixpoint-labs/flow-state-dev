/**
 * The framework's answer points: before and after an agent answers. A
 * capability fills them from a preset (memory's `capture` fills
 * `answerCompleted`); the block that runs the answer declares them, so they
 * live in core, which every capability package depends on.
 *
 * Framework-wide, so unprefixed, as the lifecycle points are. The declaring
 * block chooses how each runs (`.hook(answerCompleted, { alongside: true })`).
 */
import { z } from "zod";
import { defineHook } from "./define-hook";

/**
 * Raised before the agent answers, with the turn's input. Its shape differs per
 * flow, so the point takes any value. Workforce's agent flow declares it where
 * the turn waits for it: a fill that throws fails the turn.
 */
export const answerStarted = defineHook({ name: "answerStarted", inputSchema: z.unknown() });

/**
 * Raised after the agent answers, with the answer text. Workforce's agent flow
 * declares it alongside the turn: a fill cannot change the answer.
 */
export const answerCompleted = defineHook({ name: "answerCompleted", inputSchema: z.string() });
