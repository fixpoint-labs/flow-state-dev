/** Types for `stub-model.mjs`; see that file for what the stub serves. */
import type { IncomingMessage, ServerResponse } from "node:http";

/** The text every stubbed turn answers by default. */
export declare const STUB_ANSWER: string;

/** One call the stub answered: its path, the model asked for, the bearer key sent, and whether it streamed. */
export interface StubServed {
  path: string;
  model: string;
  key: string;
  stream: boolean;
}

/** A tool a Responses API step calls instead of answering text: its name and its arguments. */
export interface StubToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * Serve one request; each turn answers `answer(model)` (default {@link STUB_ANSWER}), unless
 * `toolCall(body)` names a tool for a Responses API step, which that step then calls.
 */
export declare function handle(
  req: IncomingMessage,
  res: ServerResponse,
  onServed?: (call: StubServed) => void,
  answer?: (model: string) => string,
  toolCall?: (body: Record<string, unknown>) => StubToolCall | undefined,
): void;
