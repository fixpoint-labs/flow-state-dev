/**
 * The ready roles the Hire form starts from: a name, the one line the lead reads to know
 * when to ask it, its instructions and its look, each filled in and still editable before the
 * hire, and the tools that read the working folder its instructions send it to. Plain data: a
 * hire from one is an ordinary hire, approved like any other.
 */
import type { BotFace, TeammateColor } from "./looks";

/** The folder-reading tools every ready role is hired with: each one's instructions say to read the working folder. */
const READS_FOLDER = ["globProjectSource", "readProjectSource", "grepProjectSource"] as const;

/** The roles the Hire form offers, in its order. */
export const READY_ROLES = [
  {
    name: "Editor",
    description: "Edits drafts for clarity, length and tone, and says what it changed.",
    instructions:
      "You edit drafts. Keep the author's meaning and voice; cut what adds nothing, fix what is unclear or wrong, and keep to the length asked. " +
      "Read the material a draft is about in the working folder before you change a fact. Return the edited text, then a short list of what you changed and why.",
    icon: "visor",
    color: "rose",
    tools: READS_FOLDER,
  },
  {
    name: "Planner",
    description: "Turns a goal into a short plan of ordered steps, with owners and open questions.",
    instructions:
      "You plan. Given a goal, write a short plan: the outcome in one line, then numbered steps in the order they can be done, each small enough to finish in a day, " +
      "with who could do it. End with the open questions that would change the plan. Read the working folder's files when the goal is about them; never invent facts.",
    icon: "dome",
    color: "mint",
    tools: READS_FOLDER,
  },
  {
    name: "Reviewer",
    description: "Reviews a draft, plan or change and reports the problems that matter, most serious first.",
    instructions:
      "You review. Read what you are given, and the working folder's files it depends on, and report the problems that matter, most serious first: " +
      "what is wrong, where, and what to do about it. Say plainly when you found nothing serious. Don't rewrite the work yourself.",
    icon: "chip",
    color: "slate",
    tools: READS_FOLDER,
  },
] as const satisfies readonly { name: string; description: string; instructions: string; icon: BotFace; color: TeammateColor; tools: readonly string[] }[];
