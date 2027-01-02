/**
 * The music models, each asked in its own way for the same plan. They are called straight, with the keys
 * Workstation runs on: the framework's own model calls carry text, not sound. A call costs money, so a
 * failed one is never tried again by itself.
 */
import { clock, lengthOf, type ModelId, MODELS, type Plan, Refused, secondsOf, sings, spansOf } from "../ui/rules";
import type { Sound } from "./sketch";

export interface Made extends Sound {
  /** What it cost in dollars, when the maker said. */
  readonly cost?: number;
}
type Ask = { readonly plan: Plan; readonly part: string | null; readonly over?: Sound; readonly signal: AbortSignal };

/** Whether this computer has the key `model` needs. */
export function hasKey(model: ModelId): boolean {
  const { env } = MODELS[model];
  return env === null || (process.env[env] ?? "").trim() !== "";
}
function keyOf(model: ModelId): string {
  if (!hasKey(model)) throw new Refused(`${MODELS[model].label} needs ${MODELS[model].env}. Add it in Settings.`);
  return process.env[MODELS[model].env!]!.trim();
}

const ENERGY = ["", "sparse, nearly still", "calm", "steady", "driving", "full, at its peak"] as const;
const split = (text: string) => text.split(/[,;\n]+/).map((one) => one.trim()).filter((one) => one !== "");

/** The plan as ElevenLabs takes it: one chunk for each section, as long as the section. */
export function compositionPlan(plan: Plan, part: string | null) {
  const voice = sings(plan, part);
  return {
    chunks: plan.sections
      .filter((section) => part === null || section.id === part)
      .map((section) => ({
        text: [`[${section.name.replace(/[[\]{}]/g, "")}]`, ...(voice && section.lyrics !== "" ? [section.lyrics.replace(/[[\]{}]/g, "")] : [])].join("\n"),
        duration_ms: Math.round(secondsOf(plan, section) * 1_000),
        positive_styles: [...split(plan.style), ...split(section.feel), ENERGY[section.energy]!, `${plan.tempo} BPM`, `${plan.beats}/4 time`, plan.key, ...(section.chords === "" ? [] : [`chord progression ${section.chords}`]), ...(section.lyrics === "" ? ["instrumental"] : split(plan.vocals))],
        negative_styles: [...split(plan.avoid), ...(section.lyrics === "" ? ["vocals", "singing"] : [])],
      })),
  };
}
/** The plan as Lyria takes it: words, with the time of each section. */
export function lyriaPrompt(plan: Plan, over: boolean): string {
  const voice = sings(plan);
  return [
    `Create a song of exactly ${Math.round(lengthOf(plan))} seconds. ${plan.style}`.trim(),
    `Tempo ${plan.tempo} BPM, ${plan.beats}/4 time, key of ${plan.key}.`,
    voice ? `Vocals: ${plan.vocals || "one lead singer"}. Sing only the lyrics given here, each in its own section.` : "Instrumental only, no vocals.",
    ...(plan.avoid === "" ? [] : [`Avoid: ${plan.avoid}.`]),
    ...(over ? ["The attached audio is a rough sketch of this song. Keep its chords, tempo and timing exactly, and replace its plain synthesizer sounds with a real arrangement."] : []),
    "",
    ...spansOf(plan).flatMap(({ section, from, to }) => [
      `[${clock(from)} - ${clock(to)}] ${section.name}: ${[section.feel, ENERGY[section.energy], ...(section.chords === "" ? [] : [`chords ${section.chords}`])].filter((one) => one !== "").join("; ")}`,
      ...(section.lyrics === "" ? [] : [`[${section.name}]`, section.lyrics]),
    ]),
  ].join("\n");
}

/** What the answer says went wrong, in one line and without anything that looks like a key. */
async function saidWrong(answer: Response, maker: string): Promise<Refused> {
  const body = await answer.text().catch(() => "");
  let why = body;
  try {
    const read = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    why = String((typeof read.error === "object" ? read.error?.message : read.error) ?? read.message ?? body);
  } catch {
    // Not JSON: its own words.
  }
  if (answer.status === 402) return new Refused(`${maker} wasn't paid: the account behind its key is out of credit.`);
  if (answer.status === 401 || answer.status === 403) return new Refused(`${maker} didn't accept the key.`);
  return new Refused(`${maker} refused (${answer.status}). ${clean(why)}`);
}
const clean = (why: string) => why.replace(/\b(sk|vck|key)[-_][\w-]{8,}/gi, "…").replace(/\s+/g, " ").slice(0, 240);

const TYPES = { mpeg: "audio/mpeg", wav: "audio/wav" } as const;
/** `bytes` as a file a browser plays, by how they start: a maker may send another kind than it says. */
export function asFile(bytes: Buffer): Sound {
  const start = bytes.subarray(0, 4).toString("latin1");
  if (start === "RIFF") return { bytes, mediaType: TYPES.wav };
  if (start.startsWith("ID3") || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)) return { bytes, mediaType: TYPES.mpeg };
  throw new Refused("What came back isn't a sound file this can play.");
}

async function elevenLabs({ plan, part, signal }: Ask): Promise<Made> {
  const answer = await fetch("https://ai-gateway.vercel.sh/v4/ai/speech-model", {
    method: "POST",
    headers: {
      authorization: `Bearer ${keyOf("elevenlabs/music-v2.5")}`,
      "content-type": "application/json",
      "ai-gateway-protocol-version": "0.0.1",
      "ai-speech-model-specification-version": "4",
      "ai-model-id": "elevenlabs/music-v2.5",
    },
    body: JSON.stringify({ text: "", providerOptions: { elevenlabs: { compositionPlan: compositionPlan(plan, part), withTimestamps: true } } }),
    signal,
  });
  if (!answer.ok) throw await saidWrong(answer, "ElevenLabs");
  const { audio, providerMetadata } = (await answer.json()) as {
    audio?: string;
    providerMetadata?: { elevenlabs?: { wordTimestamps?: { word: string; startMs: number; endMs: number }[] }; gateway?: { cost?: string } };
  };
  const words = (providerMetadata?.elevenlabs?.wordTimestamps ?? []).map(({ word, startMs, endMs }) => [word, startMs / 1_000, endMs / 1_000] as const);
  const cost = Number(providerMetadata?.gateway?.cost);
  return { ...asFile(Buffer.from(audio ?? "", "base64")), ...(words.length === 0 ? {} : { words }), ...(Number.isFinite(cost) ? { cost } : {}) };
}

async function lyria({ plan, over, signal }: Ask): Promise<Made> {
  const text = lyriaPrompt(plan, over !== undefined);
  const answer = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${keyOf("google/lyria-4")}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "google/lyria-4",
      modalities: ["text", "audio"],
      // Sound comes only as a stream, all of it at the end.
      stream: true,
      messages: [{ role: "user", content: over === undefined ? text : [{ type: "text", text }, { type: "input_audio", input_audio: { data: Buffer.from(over.bytes).toString("base64"), format: "wav" } }] }],
    }),
    signal,
  });
  if (!answer.ok) throw await saidWrong(answer, "Google Lyria");
  let audio = "";
  let cost: number | undefined;
  let whole = false;
  for (const row of (await answer.text()).split("\n")) {
    if (!row.startsWith("data: ")) continue;
    if (row.startsWith("data: [DONE]")) {
      whole = true;
      continue;
    }
    const part = JSON.parse(row.slice(6)) as { error?: { message?: string }; choices?: { delta?: { audio?: { data?: string } }; error?: { message?: string } }[]; usage?: { cost?: number } };
    const wrong = part.error ?? part.choices?.[0]?.error;
    if (wrong !== undefined) throw new Refused(`Google Lyria refused. ${clean(wrong.message ?? "")}`);
    audio += part.choices?.[0]?.delta?.audio?.data ?? "";
    cost = part.usage?.cost ?? cost;
  }
  if (!whole) throw new Refused("Google Lyria's answer broke off. It may still be charged.");
  if (audio === "") throw new Refused("Google Lyria sent no sound. It does that when it won't sing some lyrics, or a style names an artist.");
  return { ...asFile(Buffer.from(audio, "base64")), ...(cost === undefined ? {} : { cost }) };
}

export const MAKERS: Readonly<Record<Exclude<ModelId, "sketch">, (ask: Ask) => Promise<Made>>> = { "elevenlabs/music-v2.5": elevenLabs, "google/lyria-4": lyria };

/** How long `sound` lasts, in seconds, when its file says so: a WAV does, an MP3 of one bitrate nearly does. */
export function lastsOf({ bytes, mediaType }: Sound): number | undefined {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mediaType === TYPES.wav) return file.length > 44 && file.readUInt32LE(28) > 0 ? (file.length - 44) / file.readUInt32LE(28) : undefined;
  const tag = file.subarray(0, 3).toString("latin1") === "ID3" ? 10 + ((file[6]! << 21) | (file[7]! << 14) | (file[8]! << 7) | file[9]!) : 0;
  const KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const kbps = file[tag] === 0xff && (file[tag + 1]! & 0xfe) === 0xfa ? KBPS[file[tag + 2]! >> 4] : undefined;
  return kbps ? ((file.length - tag) * 8) / (kbps * 1_000) : undefined;
}
