/**
 * Text-to-speech and a model step that starts again (FIX-3375). The step
 * takes its half answer back with a second `content.added` on the message's
 * text part; the hook must not speak the withdrawn text. Audio already
 * played can't be taken back, so this covers what is still buffered or
 * queued.
 */
import { describe, expect, it, vi } from "vitest";
import type { TTSConfig, VoiceProvider } from "@flow-state-dev/core/types";
import { createResponseEmitter, type RequestStreamEventWithId } from "../src/streaming/response-emitter";
import { createTTSEmitterHook } from "../src/voice/tts-emitter-hook";

const config: TTSConfig = { model: "mock-tts", voice: "alloy" };

function setup(speak: NonNullable<VoiceProvider["speak"]>) {
  const provider: VoiceProvider = {
    id: "mock-batch:reset",
    providerName: "mock",
    abilities: { speak: true, speakStream: false, transcribe: false, listVoices: false },
    speak
  };
  const emitted: RequestStreamEventWithId[] = [];
  const emitter = createResponseEmitter({ requestId: "req_tts_reset", onEvent: (e) => void emitted.push(e) });
  const hook = createTTSEmitterHook({ config, provider, emitter });
  const send = (event: Record<string, unknown>) => hook.onEvent(event as unknown as RequestStreamEventWithId);
  send({ type: "item.added", item: { id: "m1", type: "message", role: "assistant", content: [] } });
  /** What was spoken: each emitted audio part's transcript. */
  const spoken = () =>
    emitted
      .filter((e) => e.type === "content.done" && (e as any).content?.type === "output_audio")
      .map((e) => (e as any).content.transcript);
  return { hook, send, spoken };
}

const reset = { type: "content.added", itemId: "m1", contentIndex: 0, content: { type: "output_text", text: "" } };

describe("TTS hook — a re-placed text part", () => {
  it("drops the half sentence still in the buffer", async () => {
    const speak = vi.fn(async (_opts: { text: string }) => ({ audio: new Uint8Array([1]), mediaType: "audio/mp3" }));
    const { hook, send } = setup(speak);
    send(reset);
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "The half answer was" });
    send(reset);
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "Final answer." });
    await hook.finalize();
    expect(speak.mock.calls.map(([opts]) => (opts as { text: string }).text)).toEqual(["Final answer."]);
  });

  it("keeps an earlier step's text that the re-placed part still holds", async () => {
    const speak = vi.fn(async (_opts: { text: string }) => ({ audio: new Uint8Array([1]), mediaType: "audio/mp3" }));
    const { hook, send, spoken } = setup(speak);
    send(reset);
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "Let me check that." });
    // The next step opens with its paragraph break, which lets step one's last sentence go.
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "\n\nhalf an" });
    send({ ...reset, content: { type: "output_text", text: "Let me check that." } });
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "\n\nFinal answer." });
    await hook.finalize();
    expect(spoken()).toEqual(["Let me check that.", "Final answer."]);
  });

  it("does not speak again a sentence already spoken before the reset", async () => {
    const speak = vi.fn(async (_opts: { text: string }) => ({ audio: new Uint8Array([1]), mediaType: "audio/mp3" }));
    const { hook, send, spoken } = setup(speak);
    send(reset);
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "Spoken first. " });
    await new Promise((resolve) => setTimeout(resolve, 20));
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "half an" });
    send({ ...reset, content: { type: "output_text", text: "Spoken first." } });
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: " Final answer." });
    await hook.finalize();
    expect(spoken()).toEqual(["Spoken first.", "Final answer."]);
  });

  it("drops sentences queued for synthesis that were not spoken yet", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spoken: string[] = [];
    const speak = vi.fn(async (opts: { text: string }) => {
      await gate;
      spoken.push(opts.text);
      return { audio: new Uint8Array([1]), mediaType: "audio/mp3" };
    });
    const emitted: RequestStreamEventWithId[] = [];
    const provider: VoiceProvider = {
      id: "mock-batch:reset2",
      providerName: "mock",
      abilities: { speak: true, speakStream: false, transcribe: false, listVoices: false },
      speak
    };
    const emitter = createResponseEmitter({ requestId: "req_tts_reset2", onEvent: (e) => void emitted.push(e) });
    const hook = createTTSEmitterHook({ config, provider, emitter });
    const send = (event: Record<string, unknown>) => hook.onEvent(event as unknown as RequestStreamEventWithId);
    send({ type: "item.added", item: { id: "m1", type: "message", role: "assistant", content: [] } });
    send(reset);
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "First withdrawn sentence. And more" });
    send(reset);
    send({ type: "content.delta", itemId: "m1", contentIndex: 0, delta: "Final answer." });
    release();
    await hook.finalize();
    const audioTranscripts = emitted
      .filter((e) => e.type === "content.done" && (e as any).content?.type === "output_audio")
      .map((e) => (e as any).content.transcript);
    expect(audioTranscripts).toEqual(["Final answer."]);
  });
});
