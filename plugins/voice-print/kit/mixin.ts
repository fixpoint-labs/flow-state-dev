/** The rules, in the instructions of each teammate the user lets write like them. No tools, and nothing for anyone else. */
import { defineMixin } from "@flow-state-dev/core";
import { inWords } from "../ui/rules";
import { readVoice, voiceResources } from "./store";

export const mixin = defineMixin({
  name: "voicePrint",
  resources: voiceResources,
  presets: {
    // On for every teammate, so the switch on the screen decides, not a file.
    voice: { context: (_input, ctx) => inWords(readVoice(ctx), String((ctx.session?.state as { workerId?: unknown } | undefined)?.workerId ?? "")) },
    default: ["voice"],
  },
});
