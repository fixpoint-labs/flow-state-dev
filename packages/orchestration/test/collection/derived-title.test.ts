/**
 * A task filed with no title gets a short one at the board, from one rule.
 *
 * Why: anywhere a task is listed or headed shows its title, and its goal is
 * the full brief. A follow-up filed from a popup, or any task a model files
 * without a title, used to show that whole brief as its header. Deriving at
 * the board, on both backings, covers every filing path at once.
 */
import { describe, expect, it } from "vitest";
import { chosenTitle, DERIVED_TITLE_MAX_LENGTH, derivedTitle, type TaskCollectionRef } from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import { createFakeResourceCollection, createFakeSequencerState } from "../helpers";

const BRIEF =
  "Draft the reply to the customer about the refund. Check the order history first, then\n" +
  "quote the policy section that applies.\n\nKeep it under 200 words.";

describe("derivedTitle", () => {
  it("takes the first sentence of the first line", () => {
    expect(derivedTitle(BRIEF)).toBe("Draft the reply to the customer about the refund.");
  });

  it("takes the whole first line when it has no sentence end", () => {
    expect(derivedTitle("  Fix the export button\nOn Safari it does nothing.")).toBe("Fix the export button");
  });

  it("keeps a dot that doesn't end a sentence, such as a version or a file name", () => {
    expect(derivedTitle("Bump to v1.2 in package.json")).toBe("Bump to v1.2 in package.json");
  });

  it("cuts a long first sentence to the limit, the ellipsis included", () => {
    const title = derivedTitle("word ".repeat(40));
    expect(title).toHaveLength(DERIVED_TITLE_MAX_LENGTH);
    expect(title?.endsWith("…")).toBe(true);
  });

  it("gives no title for a goal with no text", () => {
    expect(derivedTitle("  \n ")).toBeUndefined();
  });
});

describe("chosenTitle", () => {
  // A reader that shows the goal beside the title, or names a branch after it, must not repeat the goal's first sentence.
  it("answers a title the filer chose, and nothing for a derived one or none", () => {
    expect(chosenTitle({ goal: BRIEF, title: "Refund reply" })).toBe("Refund reply");
    expect(chosenTitle({ goal: BRIEF, title: derivedTitle(BRIEF) })).toBeUndefined();
    expect(chosenTitle({ goal: BRIEF })).toBeUndefined();
  });
});

const BACKINGS: Array<[string, () => Promise<TaskCollectionRef>]> = [
  [
    "state-backed",
    async () =>
      createStateBackedTaskCollection({
        collectionId: "tasks",
        state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} }),
      }),
  ],
  [
    "resource-backed",
    async () => createResourceBackedTaskCollection({ collectionId: "tasks", collection: createFakeResourceCollection() }),
  ],
];

describe.each(BACKINGS)("a task filed without a title, %s", (_name, make) => {
  it("is stored with the goal's derived title, and the goal stays whole", async () => {
    const tasks = await make();
    await tasks.createTask({ id: "t", goal: BRIEF });
    expect(tasks.get("t")).toMatchObject({ title: "Draft the reply to the customer about the refund.", goal: BRIEF });
  });

  it("keeps a title the filer gave", async () => {
    const tasks = await make();
    await tasks.createTask({ id: "t", goal: BRIEF, title: "Refund reply" });
    expect(tasks.get("t")?.title).toBe("Refund reply");
  });

  it("re-derives its title when its goal is edited, so the title never names the old brief", async () => {
    const tasks = await make();
    await tasks.createTask({ id: "t", goal: BRIEF });
    await tasks.patchSettings("t", { goal: "Close the duplicate ticket. It was filed twice." });
    expect(tasks.get("t")?.title).toBe("Close the duplicate ticket.");
  });

  it("keeps a chosen title when the goal is edited", async () => {
    const tasks = await make();
    await tasks.createTask({ id: "t", goal: BRIEF, title: "Refund reply" });
    await tasks.patchSettings("t", { goal: "Close the duplicate ticket." });
    expect(tasks.get("t")?.title).toBe("Refund reply");
  });
});
