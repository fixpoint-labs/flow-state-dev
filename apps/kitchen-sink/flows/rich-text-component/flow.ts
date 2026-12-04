/**
 * rich-text-component flow
 *
 * A non-agentic counterpoint to chat-agent: eight discrete single-shot AI
 * text transformations exposed as flow actions. No tools, no looping, no
 * cross-action state — input → one generator → streamed text.
 *
 * The `personalize` action reads user-scoped episodic + semantic memories
 * captured by chat-agent. Both flows configure `memorySystem` with the same
 * user scope, and user-scoped resources are stored at bare `userId` (no
 * flow-isolation by default), so memories captured in chat-agent are
 * visible here.
 */
import { defineFlow } from "@flow-state-dev/core";

import {
  copyeditGenerator,
  improveGenerator,
  changeToneGenerator,
  translateGenerator,
  summarizeGenerator,
  expandGenerator,
  fixCodeGenerator,
  personalizeGenerator,
} from "./generators";

const richTextComponentFlow = defineFlow({
  kind: "rich-text-component",
  requireUser: true,
  actions: {
    copyedit:    { block: copyeditGenerator    },
    improve:     { block: improveGenerator     },
    changeTone:  { block: changeToneGenerator  },
    translate:   { block: translateGenerator   },
    summarize:   { block: summarizeGenerator   },
    expand:      { block: expandGenerator      },
    fixCode:     { block: fixCodeGenerator     },
    personalize: { block: personalizeGenerator },
  },
});

const flow = richTextComponentFlow();

export default flow;
