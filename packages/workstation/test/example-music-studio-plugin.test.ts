/** The `music-studio` example plugin in the real Workstation host: what is packed, its rules, its teammate, and the takes it has made with the music models stood in for. Its screens: `example-music-studio-ui.test.tsx`. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { compositionPlan, lastsOf, lyriaPrompt } from "../../../plugins/music-studio/kit/makers";
import { SAMPLE } from "../../../plugins/music-studio/kit/sample";
import { sketch } from "../../../plugins/music-studio/kit/sketch";
import { apply, BLANK, checked, lengthOf, type Plan, lineOf, priceOf, readChord, readKey, sameMoment, type Song, soundsIn, soundsSame, whole } from "../../../plugins/music-studio/ui/rules";
import { sungIn } from "../../../plugins/music-studio/ui/sung";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "music-studio";
const PRODUCER = "music-studio.producer";
type Answer = { one?: Song; refused?: string };

const GATEWAY = "https://ai-gateway.vercel.sh/v4/ai/speech-model";
const ROUTER = "https://openrouter.ai/api/v1/chat/completions";
/** One second of an MP3 of 128 kbps, as far as anyone here looks. */
const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0]), Buffer.alloc(15_996)]);
let sent: { url: string; headers: Record<string, string>; body: any }[];
/** What the music models answer. */
let answers: (url: string, signal: AbortSignal) => Response | Promise<Response>;
const eleven = () =>
  Response.json({ audio: MP3.toString("base64"), providerMetadata: { elevenlabs: { wordTimestamps: [{ word: "Salt", startMs: 500, endMs: 700 }] }, gateway: { cost: "0.2431" } } });
const lyria = () => {
  const half = MP3.toString("base64");
  const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
  return new Response(
    `: OPENROUTER PROCESSING\n\n${event({ choices: [{ delta: { audio: { data: half.slice(0, 1_001) } } }] })}${event({ choices: [{ delta: { audio: { data: half.slice(1_001) } } }] })}${event({ choices: [], usage: { cost: 0.1 } })}data: [DONE]\n\n`,
  );
};

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV|WORKSTATION)_|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "made-up");
  vi.stubEnv("AI_GATEWAY_API_KEY", "gateway-made-up");
  vi.stubEnv("OPENROUTER_API_KEY", "router-made-up");
  sent = [];
  answers = (url) => (url === GATEWAY ? eleven() : lyria());
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== GATEWAY && url !== ROUTER) return real(input, init);
    sent.push({ url, headers: init!.headers as Record<string, string>, body: JSON.parse(String(init!.body)) });
    return answers(url, init!.signal!);
  });
});
afterEach(async () => {
  await closePlugins();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const userOf = (app: OpenedPlugin, user = "alice") => {
  const client = app.client(user);
  const run = async (action: string, input: object = {}): Promise<Answer & { status: string }> => {
    const begun = await client.flow(SLUG).send(action, input as never, { sessionId: oneOffSessionId() });
    const done = await begun.result({ pollMs: 20 });
    return { ...(done.output as Answer), status: done.status };
  };
  const view = async <T>(name: string, input: object = {}) => (await client.view(viewRef(SLUG, name), input as never)).value as T;
  const song = async (id: string) => (await view<{ one: Song | null }>("one", { id })).one;
  const file = async (name: string) => {
    const sessionId = oneOffSessionId();
    await client.flow(SLUG).createSession({ sessionId });
    return client.resources.getCollectionResourceFile(sessionId, "musicStudioSound", name);
  };
  return { client, run, view, song, file };
};
const planned = async (me: ReturnType<typeof userOf>, plan: Plan = SAMPLE) => {
  const { one } = await me.run("start", { brief: "A song", blank: true });
  return (await me.run("edit", { id: one!.id, change: { do: "plan", plan, edition: 1 } })).one!;
};

describe("music-studio plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("adds a page and a list that build", async () => {
    const app = await openPlugin(SLUG);
    for (const slot of ["pages", "sidebars"]) {
      const fill = (await app.fills(slot)).find((one) => one.key === SLUG);
      expect(fill, slot).toBeDefined();
      expect(fill!.error, slot).toBeUndefined();
    }
  });

  it("says in the list what a song looks like and which take to play: the favorite, or else the newest", () => {
    const take = { part: null, model: "sketch", follows: false, state: "ready", why: "", at: 1, seconds: 10, cost: 0, mediaType: "audio/wav", timed: false, heard: false, draft: false, plan: SAMPLE } as const;
    const song: Song = { id: "a", title: "A", brief: "", by: "user", at: 1, rev: 1, edition: 1, chat: null, plan: SAMPLE, past: [], best: null, sample: false, takes: [{ ...take, id: "t1", n: 1 }, { ...take, id: "t2", n: 2 }, { ...take, id: "t3", n: 3, state: "failed" }] };
    expect(lineOf(song).shape!.map(([seconds, energy]) => [Math.round(seconds), energy])).toEqual([[10, 1], [20, 2], [20, 4], [20, 3], [20, 5], [10, 1]]);
    expect(lineOf(song).play).toBe("t2");
    expect(lineOf({ ...song, best: "t1" }).play).toBe("t1");
    expect(lineOf({ ...song, plan: null, takes: [] })).toMatchObject({ shape: [], play: null });
  });

  it("draws and plays a song stored by 1.0.0, whose line says neither, and reads no other song for it", async () => {
    const me = userOf(await openPlugin(SLUG));
    const made = await planned(me);
    const song = (await me.run("make", { id: made.id, model: "sketch", price: 0 })).one!;
    const { shape, play, ...old } = lineOf(song);
    const read: string[] = [];
    const from = async (id: string) => (read.push(id), id === song.id ? song : undefined);
    expect(await whole(old, from)).toMatchObject({ shape, play: song.takes[0]!.id });
    expect(await whole({ ...old, shape, play }, from)).toMatchObject({ shape, play });
    // Its song went meanwhile.
    expect(await whole({ ...old, id: "gone" }, from)).toEqual({ ...old, id: "gone" });
    expect(read).toEqual([song.id, "gone"]);
  });

  it("has whole songs and single sections made, keeps what came and what it cost, per user and over a restart", async () => {
    let app = await openPlugin(SLUG);
    let me = userOf(app);
    const { id } = await planned(me);
    const whole = (await me.run("make", { id, model: "elevenlabs/music-v2.5", price: 0.25 })).one!;
    expect(whole.takes).toMatchObject([{ n: 1, state: "ready", cost: 0.2431, mediaType: "audio/mpeg", timed: true, heard: false, part: null }]);
    expect(sent[0]!.headers.authorization).toBe("Bearer gateway-made-up");
    const { chunks } = sent[0]!.body.providerOptions.elevenlabs.compositionPlan;
    expect(chunks.map((chunk: { duration_ms: number }) => chunk.duration_ms)).toEqual([10_000, 20_000, 20_000, 20_000, 20_000, 10_000]);

    await me.run("make", { id, model: "elevenlabs/music-v2.5", part: "s3", price: 0.05 });
    expect(sent[1]!.body.providerOptions.elevenlabs.compositionPlan.chunks).toHaveLength(1);
    const all = (await me.run("make", { id, model: "google/lyria-4", follows: true, price: 0.1 })).one!;
    expect(all.takes.at(-1)).toMatchObject({ n: 3, state: "ready", cost: 0.1, follows: true, timed: false });
    // The sketch goes along as sound, and both halves of the answer became one file.
    expect(Buffer.from(sent[2]!.body.messages[0].content[1].input_audio.data, "base64").subarray(0, 4).toString()).toBe("RIFF");
    expect(Buffer.from(await (await me.file(`${all.takes[2]!.id}.audio`)).arrayBuffer()).equals(MP3)).toBe(true);
    expect(await me.view("waiting")).toBe(1);

    const bob = userOf(app, "bob");
    expect(await bob.song(id)).toBeNull();
    await expect(bob.file(`${whole.takes[0]!.id}.audio`)).rejects.toMatchObject({ status: 404 });
    expect((await bob.run("make", { id, model: "sketch", price: 0 })).refused).toMatch(/deleted/);

    app = await app.restart();
    me = userOf(app);
    expect((await me.song(id))!.takes).toHaveLength(3);
    expect(JSON.parse(await (await me.file(`${whole.takes[0]!.id}.words`)).text())).toEqual([["Salt", 0.5, 0.7]]);
    await me.run("remove", { id });
    await expect(me.file(`${whole.takes[0]!.id}.audio`)).rejects.toMatchObject({ status: 404 });
  });

  it("calls no music model it doesn't know, without its key, for a higher price than was shown, or what the model can't make", async () => {
    const me = userOf(await openPlugin(SLUG));
    const { id } = await planned(me);
    const status = await me.run("make", { id, model: "openai/gpt-6-sol", price: 9 }).then(
      ({ status }) => status,
      () => "failed",
    );
    expect(status).not.toBe("completed");
    expect((await me.run("make", { id, model: "elevenlabs/music-v2.5", price: 0.1 })).refused).toMatch(/\$0\.25 now/);
    // Less than half a cent over what the user saw is over it too.
    expect((await me.run("make", { id, model: "elevenlabs/music-v2.5", price: 0.246 })).refused).toMatch(/Press again/);
    expect((await me.run("make", { id, model: "google/lyria-4", part: "s2", price: 1 })).refused).toMatch(/whole songs/);
    vi.stubEnv("AI_GATEWAY_API_KEY", "");
    expect((await me.run("make", { id, model: "elevenlabs/music-v2.5", price: 1 })).refused).toMatch(/needs AI_GATEWAY_API_KEY/);
    expect(await me.view("models")).toEqual({ ready: ["sketch", "google/lyria-4"] });
    expect(sent).toEqual([]);
    expect((await me.song(id))!.takes).toEqual([]);
  });

  it("says why a take didn't come, once, and never tries a paid call again by itself", async () => {
    const me = userOf(await openPlugin(SLUG));
    const { id } = await planned(me);
    answers = () => Response.json({ error: { message: "Lyrics blocked for key vck_abcdefgh1234567" } }, { status: 400 });
    const { one } = await me.run("make", { id, model: "elevenlabs/music-v2.5", price: 1 });
    expect(one!.takes[0]).toMatchObject({ state: "failed", why: "ElevenLabs refused (400). Lyrics blocked for key …" });
    answers = () => new Response('data: {"choices":[{"delta":{"audio":{"data":"AAAA"}}}]}\n\n');
    expect((await me.run("make", { id, model: "google/lyria-4", price: 1 })).one!.takes[1]!.why).toMatch(/broke off/);
    // Cut off in the middle of a line: still say that it may cost something.
    answers = () => new Response('data: {"choices":[{"delta":{"aud');
    expect((await me.run("make", { id, model: "google/lyria-4", price: 1 })).one!.takes[2]!.why).toMatch(/may still be charged/);
    expect(sent).toHaveLength(3);
  });

  it("stops a take, and only three are made at once", async () => {
    const me = userOf(await openPlugin(SLUG));
    const { id } = await planned(me);
    answers = (_url, signal) => new Promise((_done, fail) => signal.addEventListener("abort", () => fail(signal.reason)));
    const three = [1, 2, 3].map(() => me.run("make", { id, model: "elevenlabs/music-v2.5", price: 1 }));
    await vi.waitFor(() => expect(sent).toHaveLength(3), 5_000);
    expect((await me.run("make", { id, model: "sketch", price: 0 })).refused).toMatch(/3 takes are being made/);
    const going = (await me.song(id))!.takes;
    expect(going.every((take) => take.state === "making")).toBe(true);
    for (const take of going) await me.run("stop", { id, take: take.id });
    await Promise.all(three);
    expect((await me.song(id))!.takes.map((take) => take.why)).toEqual(Array(3).fill("You stopped it. It may still be charged."));

    // Stopped just as the sound comes: it doesn't show up after all.
    let come!: (answer: Response) => void;
    answers = () => new Promise((done) => (come = done));
    const last = me.run("make", { id, model: "elevenlabs/music-v2.5", price: 1 });
    await vi.waitFor(() => expect(sent).toHaveLength(4), 5_000);
    await me.run("stop", { id, take: (await me.song(id))!.takes[3]!.id });
    come(eleven());
    expect((await last).one!.takes[3]).toMatchObject({ state: "failed", why: "You stopped it. It may still be charged." });
  });

  it("gives Producer the plan of the song its conversation is beside, and never lets it write over the user's", async () => {
    const { resolver, calls } = scriptedModel([
      callTool("writeSongPlan", { title: "Harbor", edition: 2, plan: { ...SAMPLE, tempo: 104 } }),
      callTool("writeSongPlan", { title: "", edition: 2, plan: { ...SAMPLE, tempo: 90 } }),
      say("Done."),
      callTool("writeSongPlan", { title: "", edition: 1, plan: SAMPLE }),
      callTool("startSong", { title: "New one", brief: "A jingle", plan: BLANK }),
      say("Done."),
      say("Hello."),
    ]);
    const me = userOf(await openPlugin(SLUG, { model: resolver }));
    const workforce = createWorkforceClient(me.client);
    const { id } = await planned(me);
    const chat = (await me.run("talk", { id })).one!.chat!;
    expect((await me.run("talk", { id })).one!.chat).toBe(chat);
    const own = await workforce.ensureWorkerSession({ worker: PRODUCER });
    const flow = own.flowId ?? own.flowKind;
    await me.client.flow(flow).createSession({ sessionId: chat, state: { workerId: PRODUCER } });
    const turn = async (session: string, at = flow) => me.client.flow(at).request((await workforce.send(session, "Go on")).requestId).result();

    expect((await turn(chat)).status).toBe("completed");
    expect(calls[0]!.prompt).toContain("edition 2");
    expect(calls[0]!.prompt).toContain("Salt on the railing");
    // Its second write started from an edition that was gone by then.
    expect(calls[2]!.prompt).toContain("The user changed the plan meanwhile");
    expect(await me.song(id)).toMatchObject({ title: "Harbor", edition: 3, plan: { tempo: 104 } });
    // The plan it wrote has a free sketch of its own, and it is told so.
    expect((await me.song(id))!.takes).toMatchObject([{ n: 1, model: "sketch", state: "ready", cost: 0, heard: false, plan: { tempo: 104 } }]);
    expect(calls[1]!.prompt).toContain("Sketch 1, a free sketch of it, is in Takes now.");
    expect((await me.run("edit", { id, change: { do: "undo", edition: 3 } })).one!.plan!.tempo).toBe(96);

    // Elsewhere it can only start songs.
    await turn(own.id);
    expect(calls[4]!.prompt).toContain("works only in the conversation beside a song");
    expect((await me.view<{ songs: object[] }>("list")).songs).toContainEqual(expect.objectContaining({ title: "New one", takes: 1, unheard: 1 }));
    const writer = await workforce.ensureWorkerSession({ worker: "teammates.writer" });
    await turn(writer.id, writer.flowId ?? writer.flowKind);
    expect(calls.at(-1)!.tools).not.toContain("writeSongPlan");
    expect(sent).toEqual([]);
  });

  it("adds a sketch for each plan Producer writes, keeps the ones before, and says when it can't sound different", async () => {
    const lyrics = { ...SAMPLE, sections: SAMPLE.sections.map((section) => ({ ...section, lyrics: section.lyrics && "New words" })) };
    const { resolver, calls } = scriptedModel([
      callTool("writeSongPlan", { title: "", edition: 2, plan: { ...SAMPLE, tempo: 110 } }),
      say("Faster."),
      callTool("writeSongPlan", { title: "", edition: 3, plan: { ...lyrics, tempo: 110 } }),
      say("New words."),
      callTool("sketchSong", {}),
      say("It's there."),
    ]);
    const me = userOf(await openPlugin(SLUG, { model: resolver }));
    const workforce = createWorkforceClient(me.client);
    const { id } = await planned(me);
    const chat = (await me.run("talk", { id })).one!.chat!;
    const own = await workforce.ensureWorkerSession({ worker: PRODUCER });
    const flow = own.flowId ?? own.flowKind;
    await me.client.flow(flow).createSession({ sessionId: chat, state: { workerId: PRODUCER } });
    for (let n = 0; n < 3; n += 1) expect((await me.client.flow(flow).request((await workforce.send(chat, "Go on")).requestId).result()).status).toBe("completed");
    expect(calls[1]!.prompt).not.toContain("It sounds the same");
    expect(calls[3]!.prompt).toContain("It sounds the same as Sketch 1");
    expect(calls[5]!.prompt).toContain("Sketch 2 is already of this plan.");
    expect((await me.song(id))!.takes.map((take) => [take.n, take.state])).toEqual([[1, "ready"], [2, "ready"]]);
    expect(sent).toEqual([]);
  });

  it("sketches a change by hand once, in place of the last one nobody played", async () => {
    const me = userOf(await openPlugin(SLUG));
    let song = await planned(me);
    const { id } = song;
    const change = async (tempo: number) => {
      song = (await me.run("edit", { id, change: { do: "plan", plan: { ...SAMPLE, tempo }, edition: song.edition } })).one!;
      return (song = (await me.run("sketch", { id })).one!);
    };
    const [first] = (await change(100)).takes;
    expect((await me.run("sketch", { id })).one!.takes).toHaveLength(1);
    expect((await change(110)).takes).toMatchObject([{ n: 1, state: "ready", plan: { tempo: 110 } }]);
    await expect(me.file(`${first!.id}.audio`)).rejects.toMatchObject({ status: 404 });
    // Once played, it stays.
    await me.run("edit", { id, change: { do: "heard", take: song.takes[0]!.id } });
    expect((await change(120)).takes.map((take) => [take.n, take.plan.tempo])).toEqual([[1, 110], [2, 120]]);
    expect((await me.file(`${song.takes[0]!.id}.audio`)).size).toBeGreaterThan(1_000);
  });

  it("shows a sample with its sketch, one at a time, gone in one press", async () => {
    const me = userOf(await openPlugin(SLUG));
    const { one } = await me.run("sample");
    expect(one!.takes).toMatchObject([{ model: "sketch", state: "ready", cost: 0 }]);
    expect((await me.run("sample")).one!.id).toBe(one!.id);
    await me.run("remove", { id: one!.id });
    expect(await me.view("list")).toEqual({ songs: [] });
  });
});

describe("the rules of a song", () => {
  it("refuses a plan that can't be played, and says what is wrong", () => {
    const with1 = (change: object) => () => checked({ ...BLANK, sections: [{ ...BLANK.sections[1]!, ...change }] });
    expect(with1({ chords: "C Hm" })).toThrow("“Hm” isn't a chord");
    expect(with1({ chords: "C G Am", bars: 2 })).toThrow("3 chords for 2 bars");
    expect(with1({ bars: 1, chords: "C" })).toThrow("would last 2 seconds");
    expect(with1({ lyrics: "a".repeat(1_201) })).toThrow("It can be up to 1200");
    expect(() => checked({ ...BLANK, key: "H" })).toThrow("isn't a key");
    expect(() => checked({ ...BLANK, sections: Array.from({ length: 5 }, () => ({ ...BLANK.sections[1]!, bars: 40 })) })).toThrow("up to 5:00");
  });
  it("gives each section an id that stays, and a copied one a new one", () => {
    const [intro, verse] = BLANK.sections;
    expect(checked({ ...BLANK, sections: [verse!, { ...verse!, id: "" }, verse!, intro!] }).sections.map((section) => section.id)).toEqual(["s2", "s3", "s4", "s1"]);
  });
  it("reads keys and chords as people write them", () => {
    expect([readKey("a minor"), readKey("Gb"), readKey("C#m"), readKey("X")]).toEqual(["A minor", "F# major", "Db minor", undefined]);
    expect(readChord("F#m7")).toEqual({ root: 6, bass: 6, shape: [0, 3, 7, 10] });
    expect(readChord("C/E")).toMatchObject({ root: 0, bass: 4 });
    expect(readChord("F♯m7/C♯")).toEqual(readChord("F#m7/C#"));
    expect(readChord("F♯m7/C♯")).toBeDefined();
    expect(readChord("constructor")).toBeUndefined();
  });
  it("goes on at the same place of the song in another take", () => {
    const fast = { ...SAMPLE, tempo: 120 };
    const from = { plan: SAMPLE, part: null, lasts: 100 };
    // Halfway through the chorus, which begins at 30 of 100 seconds, and at 24 of 80.
    expect(sameMoment(from, 40, { plan: fast, part: null, lasts: 80 })).toBeCloseTo(32);
    expect(sameMoment(from, 40, { plan: SAMPLE, part: "s3", lasts: 20 })).toBeCloseTo(10);
    expect(sameMoment(from, 40, { plan: SAMPLE, part: "s1", lasts: 10 })).toBe(0);
  });
  it("keeps a take the user deleted or stopped from coming back", () => {
    const song = { takes: [], edition: 1, plan: BLANK, best: null, rev: 1 } as unknown as Song;
    expect(apply(song, { do: "came", take: "t-1", seconds: 1, cost: 1, mediaType: "audio/mpeg", timed: false })).toBe(song);
  });
  it("lines up the lyrics with what was sung, also when the singer skips or adds words", () => {
    const plan = { ...BLANK, sections: [{ ...BLANK.sections[1]!, lyrics: "Salt on the railing,\ntar on the pier" }] };
    const words = [["salt", 1, 2], ["ooh", 2, 3], ["railing", 3, 4], ["Tar", 5, 6], ["pier", 7, 8]] as const;
    expect(sungIn(plan, null, words)[0]!.lines.map((line) => line.map((word) => word.from))).toEqual([[1, undefined, undefined, 3], [5, undefined, undefined, 7]]);
  });
});

describe("what a sketch plays", () => {
  const of = (change: object, feel = "") => soundsIn({ ...BLANK, ...change }, { ...BLANK.sections[1]!, feel });
  it("plays near the instruments named first, in the section and then in the style", () => {
    expect(of({ style: "slow, crystal singing bowls, bansuri flute, nylon guitar" }).families).toEqual(["bells", "held"]);
    expect(of({ style: "flute and bowls" }, "guitar alone").families).toEqual(["plucked"]);
    expect(of({ style: "no piano, harp" }).families).toEqual(["plucked"]);
    expect(of({ style: "harp, strings", avoid: "strings, heavy reverb" }).families).toEqual(["plucked"]);
    expect(of({ style: "lofi, bass guitar" })).toEqual({ families: ["keys"], drums: 2 });
  });
  it("leaves out drums the plan doesn't want, and not those it only wants different", () => {
    expect(of({ style: "nearly beatless, bowls" }).drums).toBe(0);
    expect(of({ style: "nearly beatless, bowls" }, "a faint frame drum once a bar").drums).toBe(1);
    expect(of({ avoid: "drums, distortion" }).drums).toBe(0);
    expect(of({ avoid: "electronic drums" }).drums).toBe(2);
    expect(of({ avoid: "heavy drums" }).drums).toBe(1);
    expect(of({ style: "brushed drums" }, "without drums").drums).toBe(0);
  });
  it("tells a change that is heard in a sketch from one that isn't", () => {
    expect(soundsSame(SAMPLE, { ...SAMPLE, vocals: "a choir", avoid: "reverb" })).toBe(true);
    expect(soundsSame(SAMPLE, { ...SAMPLE, style: "singing bowls, no drums" })).toBe(false);
  });
});

describe("what the music models are asked", () => {
  it("gives ElevenLabs each section's length and sound, and no voice where nobody sings", () => {
    const { chunks } = compositionPlan(SAMPLE, null);
    expect(chunks[0]).toMatchObject({ text: "[Intro]", duration_ms: 10_000 });
    expect(chunks[0]!.negative_styles).toContain("vocals");
    expect(chunks[1]!.text).toContain("Salt on the railing");
    expect(chunks[1]!.positive_styles).toEqual(expect.arrayContaining(["warm indie folk", "96 BPM", "G major", "chord progression G Cadd9 G D Em Cadd9 G D"]));
  });
  it("gives Lyria the times of the sections, and says when nobody sings", () => {
    const words = lyriaPrompt(SAMPLE, false);
    expect(words).toContain("exactly 100 seconds");
    expect(words).toContain("[0:10 - 0:30] Verse 1:");
    expect(lyriaPrompt(BLANK, true)).toMatch(/no vocals[\s\S]*Keep its chords/);
  });
  it("plays a sketch as long as the plan, loud enough and never broken, the same each time", async () => {
    const short = { ...SAMPLE, sections: SAMPLE.sections.slice(1, 3) };
    const made = await sketch(short);
    expect(lastsOf(made)).toBeCloseTo(lengthOf(short), 2);
    const samples = new Int16Array(made.bytes.buffer.slice(made.bytes.byteOffset + 44, made.bytes.byteOffset + made.bytes.byteLength));
    const most = samples.reduce((top, one) => Math.max(top, Math.abs(one)), 0);
    expect(most).toBeGreaterThan(8_000);
    expect(most).toBeLessThan(30_000);
    expect(Buffer.from(made.bytes).equals(Buffer.from((await sketch(short)).bytes))).toBe(true);
    expect(priceOf("sketch", short, null)).toBe(0);
  });
});
