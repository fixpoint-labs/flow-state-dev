/**
 * The framework's answer points: before and after an agent answers. A
 * capability fills them from a preset (memory's `capture` fills
 * `answerCompleted`); the block that runs the answer places them, so they
 * live in core, which every capability package depends on.
 *
 * Framework-wide, so unprefixed, as the lifecycle points are. The placement
 * chooses how each runs (`.sideChain(answerCompleted.block)` runs it alongside).
 */
import { z } from "zod";
import { defineHook } from "./define";

/**
 * Raised before the agent answers, with the turn's input. Its shape differs per
 * flow, so the point takes any value. Workforce's agent flow places it where
 * the turn waits for it: a fill that throws fails the turn when it is the only fill.
 */
export const answerStarted = defineHook({ name: "answerStarted", inputSchema: z.unknown() });

/**
 * Raised after the agent answers, with the answer text. Workforce's agent flow
 * places it alongside the turn: a fill cannot change the answer.
 */
export const answerCompleted = defineHook({ name: "answerCompleted", inputSchema: z.string() });
