/**
 * What plugins add under a task's result (the `workstation` kit's
 * `resultSections` slot): a titled section each, lowest `order` first, each in
 * its own error fence, so one that throws takes only its own place. A section
 * is told which task it is under and how to open Workstation's own screens;
 * it is given no way to press the task's button.
 */
import { useMemo } from "react";
import { UiFill } from "@flow-state-dev/app/react";
import { usePluginFills, WORKSTATION_KIT } from "../lib/plugin-fills";
import { useFillLinks } from "./fill-links";
import type { WorkstationResultSectionProps } from "./fill-props";

const SLOT = "resultSections";
const NONE: readonly string[] = [];

export function ResultSections({ sessionId, taskId }: { sessionId: string; taskId: string }) {
  const { fills } = usePluginFills(SLOT, NONE, "section under a task's result", "one of Workstation's own");
  const links = useFillLinks();
  const props = useMemo(() => ({ ...links, sessionId, taskId }) satisfies WorkstationResultSectionProps, [links, sessionId, taskId]);
  return fills.map((fill) => (
    <section key={fill.key} aria-label={fill.title ?? fill.key} data-result-section={fill.key} className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3.5 py-3 text-sm">
      <h3 className="font-mono text-xs font-medium tracking-[0.08em] text-text-3 uppercase">{fill.title ?? fill.key}</h3>
      <UiFill fill={fill} where={`${WORKSTATION_KIT}.${SLOT}`} props={props} />
    </section>
  ));
}
