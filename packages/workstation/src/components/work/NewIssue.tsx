// FIX-3539.
/** *New issue*: what to do, how anyone can tell it's done, and who does it. It's added as the user who sends it, and runs at once unless *Start now* is off. */
import { useState, type FormEvent } from "react";
import { useTeam } from "../../../plugin-ui/data";
import { coderLabel } from "../../lib/coders";
import { takesTasks } from "../../lib/roster";
import { readStored, writeStored } from "../../lib/stored";
import { itemIdOf, useItemActions } from "../../lib/work-items";
import { cn } from "../../lib/utils";
import { Field, field } from "../TeammateForms";
import { Toggle } from "../Toggle";
import { Button } from "../ui/button";

/** Where the coder picked last is kept, in this browser. */
const LAST_CODER = "workstation.issueCoder";
export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
const SORTS = ["bug", "enhancement", "addition"] as const;
/** A textarea's lines, as criteria. */
export const linesOf = (text: string): string[] => text.split("\n").map((line) => line.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);

export function NewIssue({ onAdded }: { onAdded: (id: string) => void }) {
  const coders = useTeam()?.filter(takesTasks);
  const { act, busy, problem } = useItemActions();
  const [draft, setDraft] = useState({ title: "", goal: "", criteria: "", priority: "", sort: "", coder: readStored(LAST_CODER) ?? "", start: true });
  const set = (next: Partial<typeof draft>) => setDraft((was) => ({ ...was, ...next }));
  // One coder needs no choice, and one that's gone counts for nothing.
  const coder = coders?.length === 1 ? coders[0]!.id : (coders?.find(({ id }) => id === draft.coder)?.id ?? "");
  const ready = draft.title.trim() !== "" && draft.goal.trim() !== "" && coder !== "";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    const criteria = linesOf(draft.criteria);
    const added = await act("create", {
      type: "issue",
      title: draft.title.trim(),
      goal: draft.goal.trim(),
      ...(criteria.length === 0 ? {} : { criteria }),
      ...(draft.priority === "" ? {} : { priority: draft.priority }),
      fields: { coder, ...(draft.sort === "" ? {} : { kind: draft.sort }) },
      start: draft.start,
    });
    if (added === undefined) return;
    writeStored(LAST_CODER, coder);
    onAdded(itemIdOf(added));
  };
  const input = cn(field, "w-full text-sm");
  return (
    <form aria-label="New issue" onSubmit={(event) => void submit(event)} className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 py-6">
      <h2 className="text-lg font-semibold">New issue</h2>
      <Field label="Title">
        <input value={draft.title} onChange={(e) => set({ title: e.target.value })} className={input} />
      </Field>
      <Field label="Goal" hint="What should be true once it's done.">
        <textarea rows={3} value={draft.goal} onChange={(e) => set({ goal: e.target.value })} className={cn(input, "field-sizing-content max-h-80")} />
      </Field>
      <Field label="Criteria" hint="One a line: how anyone can tell it's done. Left empty, they're written for you.">
        <textarea rows={3} value={draft.criteria} onChange={(e) => set({ criteria: e.target.value })} className={cn(input, "field-sizing-content max-h-80")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Coder">
          <select value={coder} disabled={coders === undefined || coders.length === 0} onChange={(e) => set({ coder: e.target.value })} className={input}>
            {coder === "" ? <option value="">{coders === undefined ? "Loading…" : coders.length === 0 ? "No coder is hired" : "Choose a coder"}</option> : null}
            {(coders ?? []).map((each) => (
              <option key={each.id} value={each.id}>
                {coderLabel(each)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select value={draft.priority} onChange={(e) => set({ priority: e.target.value })} className={input}>
            <option value="">None</option>
            {PRIORITIES.map((each) => (
              <option key={each}>{each}</option>
            ))}
          </select>
        </Field>
        <Field label="Kind">
          <select value={draft.sort} onChange={(e) => set({ sort: e.target.value })} className={input}>
            <option value="">Not said</option>
            {SORTS.map((each) => (
              <option key={each} value={each}>
                {each.charAt(0).toUpperCase() + each.slice(1)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="flex items-center gap-2 text-sm">
        <Toggle on={draft.start} onChange={(start) => set({ start })} label="Start now" />
        <span aria-hidden>Start now</span>
      </div>
      {problem === null ? null : <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <div>
        <Button type="submit" disabled={!ready || busy}>
          {busy ? "Adding…" : draft.start ? "Add and start" : "Add issue"}
        </Button>
      </div>
    </form>
  );
}
