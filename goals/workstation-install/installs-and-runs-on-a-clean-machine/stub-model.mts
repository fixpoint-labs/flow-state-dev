/**
 * The scripted model: the packed-install check's stub endpoint (`scripts/packed-install/fixtures/stub-model.mjs`)
 * on a free loopback port, answering one line naming the model each turn asked for, and recording each call's
 * model and key, so a leg grades which model and key a real turn used, not the reply's wording.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { handle, type StubToolCall } from "../../../scripts/packed-install/fixtures/stub-model.mjs";

/** One request the stub answered: the model asked for and the bearer key sent. */
export interface StubCall {
  path: string;
  model: string;
  key: string;
}

/** The line every turn answers, for `model`. */
export const stubAnswer = (model: string) => `Stub answer from ${model}.`;

/**
 * Start the stub. `base` is the `OPENAI_BASE_URL` to hand the app. `toolCall`, when given, picks the
 * steps that call a tool instead of answering (`handle`'s); `answer` is the line a model answers.
 */
export async function startStubModel(toolCall?: (body: Record<string, unknown>) => StubToolCall | undefined, answer: (model: string) => string = stubAnswer): Promise<{ base: string; calls: StubCall[]; close: () => Promise<void> }> {
  const calls: StubCall[] = [];
  const server = createServer((req, res) => handle(req, res, ({ path, model, key }) => calls.push({ path, model, key }), answer, toolCall));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, calls, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
