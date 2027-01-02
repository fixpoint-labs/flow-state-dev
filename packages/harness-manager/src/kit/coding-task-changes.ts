/**
 * What a finished coding task changed, whole: its commits' subjects and every file's patch, as one
 * text for somebody who judges the work and never saw it done. It comes from git by the run's own
 * record, never from what the run said. Work that can't be read, or only in part, is said to be so:
 * half a change reads as a whole one.
 */
import { handler } from "@flow-state-dev/core";
import { MAX_DIFF_FILES, readRunChanges, readRunCommits } from "@flow-state-dev/workspace";
import { z } from "zod";
import { runCommitsAt } from "../run-changes";
import { readRunRecord, RUNS, runRecordCollection, runTopic } from "../run-record";
import { runTaskBoardSegment } from "../workspace";
import { BOARD } from "./coding-board";

/** The unchanged lines shown around each change: enough to see what it sits in. */
const CONTEXT = 20;

/** The most of a task's changes that's read, in characters: about what a model can judge at once. */
const MOST_CHANGES = 300_000;

/** The part of a coding run's result that says which run it was. */
const ranSchema = z.object({ issue: z.string(), phase: z.string(), branch: z.string().nullable() });

/**
 * A block that reads one finished task's changes: what the work items kit's `coding.changes` takes.
 * `{ changes: null }` for a task that isn't a coding task, or that worked on no repository.
 */
export const codingTaskChanges = () =>
  handler({
    name: "coding-task-changes",
    // Its answer is the whole diff, which git keeps: a run's own record has no use for it.
    transient: true,
    inputSchema: z.object({ task: z.string(), session: z.string(), assignee: z.string().nullable(), output: z.unknown() }),
    outputSchema: z.union([z.object({ failed: z.string().min(1) }), z.object({ changes: z.string().nullable() })]),
    resources: { [RUNS]: runRecordCollection },
    execute: async ({ session, output }, ctx) => {
      const ran = ranSchema.safeParse(output);
      if (!ran.success || ran.data.branch === null) return { changes: null };
      const record = await readRunRecord(ctx, runTopic(runTaskBoardSegment(BOARD, session), ran.data.issue, ran.data.phase));
      if (record?.workspacePath == null) return { failed: "Nothing says where its changes are." };
      const { cwd, baseRef, cut, head } = await runCommitsAt(record.workspacePath, record);
      const unread = { failed: `Git couldn't read its changes on ${ran.data.branch}.` };
      const [{ diff }, commits] = [await readRunChanges(cwd, baseRef, cut, head), await readRunCommits(cwd, baseRef, cut, { cut: record.baseCommit ?? null, ...head })];
      if (diff?.verified !== true || !commits.verified) return unread;
      if (diff.fileCount > diff.files.length) return { failed: `It changed ${diff.fileCount} files, and at most ${MAX_DIFF_FILES} can be read.` };
      const patches: string[] = [];
      let length = 0;
      for (const { path } of diff.files) {
        const { patch } = await readRunChanges(cwd, baseRef, cut, { path, context: CONTEXT, ...head });
        if (patch?.verified !== true) return unread;
        if (patch.truncated) return { failed: `What it changed in ${path} is too long to be read whole.` };
        length += patch.patch.length;
        if (length > MOST_CHANGES) return { failed: "What it changed is too long to be read whole." };
        patches.push(patch.patch);
      }
      return { changes: `Commits:\n${commits.subjects.map((subject) => `- ${subject}`).join("\n") || "none"}\n\n${patches.join("\n") || "No file changed."}` };
    },
  });
