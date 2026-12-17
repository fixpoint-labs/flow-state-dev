/**
 * Generated from the workflow config "triage": Classify a ticket, look into it, tag and route it, scan its files, and draft a reply.
 * Regenerate from the config, or take it over: edit this file by hand and drop the config.
 */
import { sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { catalog } from "../example";
import { runtime, workflowStateSchema } from "../compile";

const same = (v: unknown) => v;
const always = () => true;

export const triage = sequencer({ name: "triage", inputSchema: z.any(), stateSchema: workflowStateSchema })
  .tap(runtime.start)
  .step(runtime.input({"text":"$input.text"}), catalog.classify)
  .tap(runtime.save("kind"))
  .branch({
    then: [same, runtime.when({"ref":"$.label","eq":"bug"}), sequencer({ name: "triage/1-then", inputSchema: z.any() })
    .step(runtime.input({"text":"$input.text"}), catalog.reproduce)],
    else: [same, always, sequencer({ name: "triage/1-else", inputSchema: z.any() })
    .step(runtime.input({"text":"$input.text"}), catalog.searchDocs)]
  })
  .tap(runtime.save("found"))
  .parallel({
    tags: sequencer({ name: "triage/2-tags", inputSchema: z.any() })
    .step(runtime.input({"text":"$input.text"}), catalog.tag),
    owner: sequencer({ name: "triage/2-owner", inputSchema: z.any() })
    .step(runtime.input("$steps.kind"), catalog.route)
  })
  .tap(runtime.save("meta"))
  .forEach(runtime.items("$input.files"), sequencer({ name: "triage/3-each", inputSchema: z.any() })
    .step(runtime.input({"file":"$"}), catalog.scan))
  .tap(runtime.save("scans"))
  .tap(runtime.loopStart("4"))
  .doUntil(runtime.loopDone("4", {"ref":"$.score","gt":2}, 5), sequencer({ name: "triage/4-loop", inputSchema: z.any() })
    .step(runtime.input({"text":"$input.text","previous":"$"}), catalog.draftReply))
  .map(runtime.input({"label":"$steps.kind.label","owner":"$steps.meta.owner","tags":"$steps.meta.tags","reproduced":"$steps.found.reproduced","scans":"$steps.scans","reply":"$.reply","rounds":"$.score"}));
