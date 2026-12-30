#!/usr/bin/env node
/**
 * Compares the models core ships (`MODEL_LIST`) with the lists OpenRouter and
 * Vercel's gateway publish. Needs the network and no key. It is part of a
 * release, not of CI, because the lists change without a change here.
 *
 *   node scripts/check-model-list.mjs
 *
 * Fails when a listed model is on neither list: retired, or misspelled. Then it
 * names each text model the same makers put out in the last 90 days that isn't
 * listed, for someone to add or leave out.
 */
import { MODEL_LIST, modelKey } from "../packages/core/src/models/model-list.ts";

const RECENT_DAYS = 90;
const SOURCES = [
  { name: "OpenRouter", url: "https://openrouter.ai/api/v1/models", released: (m) => m.created, text: (m) => m.architecture?.output_modalities?.join() === "text" },
  { name: "Vercel AI Gateway", url: "https://ai-gateway.vercel.sh/v1/models", released: (m) => m.released, text: (m) => m.type === "language" },
];

const makerOf = (id) => id.slice(0, id.indexOf("/"));
const listed = new Set(MODEL_LIST.map((model) => modelKey(model.id)));
const makers = new Set([...listed].map(makerOf));
const since = Date.now() / 1000 - RECENT_DAYS * 86_400;
const served = new Map([...listed].map((id) => [id, []]));
const recent = new Set();

for (const source of SOURCES) {
  const response = await fetch(source.url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${source.name} answered ${response.status} for ${source.url}`);
  const { data } = await response.json();
  if (!Array.isArray(data) || data.length === 0) throw new Error(`${source.name} sent no models from ${source.url}`);
  for (const model of data) {
    const id = modelKey(model.id);
    served.get(id)?.push(source.name);
    if (!listed.has(id) && makers.has(makerOf(id)) && !/:|-(batch|fast)$/.test(id) && source.text(model) && source.released(model) > since) recent.add(id);
  }
}

const missing = [...served].filter(([, by]) => by.length === 0).map(([id]) => id);
console.log(`${listed.size - missing.length} of ${listed.size} listed models are served by ${SOURCES.map((source) => source.name).join(" or ")}.`);
if (recent.size > 0) console.log(`\nFrom the same makers in the last ${RECENT_DAYS} days, and not listed:\n${[...recent].sort().map((id) => `  ${id}`).join("\n")}`);
if (missing.length > 0) {
  console.error(`\nServed by neither. Take each out of packages/core/src/models/model-list.ts, or correct its name:\n${missing.map((id) => `  ${id}`).join("\n")}`);
  process.exitCode = 1;
}
