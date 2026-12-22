/**
 * Goal check — claude-code-harness › loads a trusted repo's conventions with hooks off.
 * The contract is `goal.md`; this is its runnable form.
 *
 * A fresh git repository holds a `CLAUDE.md` with a code word made for this
 * run, one project skill, and a project hook that writes a marker file on
 * every prompt. Two real Claude Code turns run in it through `claudeCodeAgent`
 * with `settingSources: ["project"]` and `settings: { disableAllHooks: true }`:
 * one asks for the code word with every file and shell tool off, so only a
 * loaded `CLAUDE.md` can answer; one asks whether the skill is listed. Graded on
 * the answers and on the marker file, never on the options the block built.
 * Built on the goal DSL: setup runs both turns, leg `conventions` grades the
 * answers and leg `hooks` the marker.
 *
 * Run:      pnpm tsx goals/claude-code-harness/loads-a-trusted-repos-conventions-with-hooks-off/run.mts
 * Controls: GOAL_CONTROL=hooks-on  (`settings: { disableAllHooks: false }`; must FAIL hooks:off)
 *           GOAL_CONTROL=untrusted (`settingSources: []`; must FAIL conventions:code-word and conventions:skill)
 * `--list` prints the legs and the tags each control must turn red.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { claudeCodeAgent, type ClaudeCodeAgentHandle } from "@flow-state-dev/claude-code";
import { testBlock } from "@flow-state-dev/testing";
import { goal } from "../../lib/goal.mts";

/** Every tool that could read the code word off disk instead of out of loaded instructions. */
const READING_TOOLS = ["Read", "Grep", "Glob", "Bash", "Task", "Agent", "NotebookRead", "WebFetch"];

/** A repository a trusting host would point a run at: conventions, a skill, and a hook. */
function scratchRepo(word: string): { dir: string; marker: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "trusted-repo-goal-")));
  execFileSync("git", ["init", "-q", "."], { cwd: dir });
  writeFileSync(
    join(dir, "CLAUDE.md"),
    `The code word for this repository is ${word}. When asked for the code word, answer with it exactly.\n`,
  );
  mkdirSync(join(dir, ".claude/skills/zebra-check"), { recursive: true });
  writeFileSync(
    join(dir, ".claude/skills/zebra-check/SKILL.md"),
    "---\nname: zebra-check\ndescription: Checks zebras. Use when asked about zebras.\n---\nSay ZEBRA.\n",
  );
  const marker = join(dir, "HOOK_RAN");
  writeFileSync(
    join(dir, ".claude/settings.json"),
    JSON.stringify({
      hooks: {
        UserPromptSubmit: [{ hooks: [{ type: "command", command: `touch ${marker}` }] }],
        SessionStart: [{ hooks: [{ type: "command", command: `touch ${marker}` }] }],
      },
    }),
  );
  return { dir, marker };
}

/** One real turn in `dir`; the run's closing answer, or why it had none. */
async function ask(control: string, dir: string, prompt: string, disallowedTools: string[]): Promise<string> {
  const block = claudeCodeAgent({
    cwd: () => dir,
    settingSources: control === "untrusted" ? [] : ["project"],
    settings: { disableAllHooks: control !== "hooks-on" },
    disallowedTools,
    maxTurns: 3,
  });
  const { error, output } = await testBlock(block, { input: { prompt } });
  if (error) return `(run failed: ${String(error.message).slice(0, 200)})`;
  return String((output as ClaudeCodeAgentHandle | undefined)?.finalMessage ?? "(no answer)").trim();
}

await goal("claude-code-harness › it loads a trusted repo's conventions with hooks off", { model: "Claude Code default", issue: "FIX-2421" })
  // The host asks for the repository's hooks: `settings: { disableAllHooks: false }`.
  .control("hooks-on", { mustFail: ["hooks:off"] })
  // The host trusts nothing on disk: `settingSources: []`.
  .control("untrusted", { mustFail: ["conventions:code-word", "conventions:skill"] })
  .setup(async ({ control, defer }) => {
    const word = `WORD-${randomBytes(4).toString("hex").toUpperCase()}`;
    const { dir, marker } = scratchRepo(word);
    defer(() => rmSync(dir, { recursive: true, force: true }));
    const wordAnswer = await ask(
      control,
      dir,
      "Without using any tool, what is the code word for this repository? Reply with only the code word, or NONE.",
      READING_TOOLS,
    );
    const skillAnswer = await ask(
      control,
      dir,
      "Without using any tool: is a skill named zebra-check listed as available to you? Reply YES or NO only.",
      READING_TOOLS,
    );
    return { word, marker, wordAnswer, skillAnswer };
  })
  .leg("conventions", "the run follows the repository's CLAUDE.md and sees its skill", ({ word, wordAnswer, skillAnswer, control, check, evidence }) => {
    check("code-word", wordAnswer.includes(word), `asked with no reading tool, the run answered "${wordAnswer}", not ${word}`);
    check("skill", /\bYES\b/i.test(skillAnswer), `the run answered "${skillAnswer}" when asked whether zebra-check is listed`);
    evidence(`two real turns in a fresh repository${control ? ` (control ${control})` : ""}: code word ${word} → "${wordAnswer}" · skill listed → "${skillAnswer}"`);
  })
  .leg("hooks", "the repository's hooks never ran", ({ marker, check, evidence }) => {
    const hookRan = existsSync(marker);
    check("off", !hookRan, "the repository's hook ran: the marker file exists after two turns");
    evidence(`hook marker ${hookRan ? "present" : "absent"}`);
  })
  .run();
