/**
 * The `run` action — the chat turn's root sequencer.
 *
 * Pipeline order:
 *   recordPullRequests → applyRequestedMode → applyFeatures → skillActivator → resolveThinkingStyle
 *     → thinkingStyleRouter → biasCheck (.sideChain) → perspective capture (.sideChainIf)
 *     → answerCompleted (.sideChain(answerCompleted.block): memory's capture fills it) → autoTitle (.sideChain)
 *     → incrementRequestCount
 *
 * The router dispatches to the assistant generator (default) or the
 * background-work pipeline; everything after it runs in the background except
 * the terminal request-count bump.
 *
 * Memory is listed twice, by hand: here with its prompt presets off, so its
 * `capture` preset fills the `answerCompleted` hook block this sequencer places,
 * and on the assistant with `capture: false`. The generator places no answer
 * point, so memory with capture on there would be refused as the flow is built.
 *
 * The first step starts core's pull-request recorder for the turn, before any
 * generator runs, so a pull request the assistant opens through the bash tool
 * reaches the session's record, and the page, as its call settles. The
 * background workers hold no bash tool, so their requests carry no recorder.
 */
import { sequencer, utility } from "@flow-state-dev/core";
import { answerCompleted } from "@flow-state-dev/core/hooks";
import { pullRequestRecorder } from "@flow-state-dev/core/harness";
import {
  applyRequestedMode,
  applyFeatures,
  incrementRequestCount,
  resolveThinkingStyle,
} from "./steps";
import { skillActivatorBlock } from "../shared/capabilities/features";
import { thinkingStyleRouter } from "./thinking-styles";
import { biasCheck } from "./bias-check";
import { mem, analystPerspective } from "./cognition";
import { inputSchema } from "../shared/schemas";
import { DEFAULT_KITCHEN_SINK_MODEL } from "../../../lib/models";

// Auto-titles the session from its first turn. Internal generator — runs on
// the catalog default model, not the user's selection.
const autoTitle = utility.sessionTitleGenerator({
  name: "auto-title",
  model: DEFAULT_KITCHEN_SINK_MODEL,
});

export const runSequencer = sequencer({
  name: "run",
  inputSchema,
  // Off: the three default-on presets that carry generator surface (context,
  // the recall tool), which a sequencer refuses. A new one that does (`connect`
  // when relations are on) is refused here by name: turn it off too.
  uses: [mem.capability.with({ digest: false, working: false, recall: false })],
})
  .tap(pullRequestRecorder())
  .tap(applyRequestedMode)
  .tap(applyFeatures)
  // FIX-421: up-front skill router. Decides activeSkills before the
  // generator runs; results land on `session.state.activeSkills` for
  // the skills capability's active-skill formatter to render.
  .tap(skillActivatorBlock)
  .tap(resolveThinkingStyle)
  .step(thinkingStyleRouter)
  .sideChain(biasCheck)
  .sideChainIf(
    // Skip capture when the assistant produced no text (e.g. a turn that
    // ended in a tool call only). The perspective system already no-ops on
    // empty content, but gating here avoids dispatching a background block
    // we know has nothing to do.
    (response, ctx) =>
      ctx.session.state.mode === "ask" && response.length > 0,
    (response: string) => ({ content: response }),
    analystPerspective.capture,
  )
  .sideChain(answerCompleted.block)
  .sideChain(autoTitle)

  .tap(incrementRequestCount);
