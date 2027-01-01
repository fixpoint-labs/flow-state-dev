/**
 * The Edit dialog for one teammate, wherever it is opened from: its notch, or
 * a right-click on it in the sidebar. It reads the teammate's instructions
 * from the server each time it opens, saves through the roster, and offers
 * Reset once the teammate was edited.
 */
import { useEffect, useState } from "react";
import type { RosterEntry, WorkerInstructions } from "@flow-state-dev/workforce/browser";
import { errorText } from "@flow-state-dev/core/helpers";
import type { Look } from "../lib/looks";
import { displayName, handsOutTasks, settingOf, takesSetting, useWorkforce } from "../lib/roster";
import { EditForm, TeammateDialog, type SettingsChoices } from "./TeammateForms";
import { ResetButton } from "./TeammatePanel";

export function EditTeammateDialog({
  worker,
  look,
  choices,
  defaults,
  open,
  onOpenChange,
}: {
  worker: RosterEntry;
  look: Look;
  /** What its model, and who it hands tasks to, are picked from. */
  choices?: SettingsChoices;
  /** The lab's model, which a teammate with none of its own runs on. */
  defaults?: { model?: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workforce = useWorkforce();
  const name = displayName(worker);
  const close = () => onOpenChange(false);
  // A flow that takes no picture leaves its plugin's icon on, so a face picked there would never show.
  const takesLook = takesSetting(worker, "icon") && takesSetting(worker, "color") && (look.picture === undefined || takesSetting(worker, "avatar"));
  // A file's teammate's core instructions and your additions, or a hired one's own.
  const [instructions, setInstructions] = useState<{ value?: WorkerInstructions; problem?: string }>({});
  useEffect(() => {
    if (!open) return;
    let live = true;
    setInstructions({});
    workforce.instructions(worker.id).then(
      (value) => live && setInstructions({ value }),
      (error: unknown) => live && setInstructions({ problem: errorText(error) }),
    );
    return () => {
      live = false;
    };
  }, [open, workforce, worker.id]);
  return (
    <TeammateDialog open={open} onOpenChange={onOpenChange} title={`Edit ${name}`} description={`${name}'s name, instructions, look, list and model. Changes apply from its next turn.`}>
      <EditForm
        instructions={instructions.value}
        instructionsProblem={instructions.problem}
        name={name}
        choices={{ ...(takesSetting(worker, "model") ? { models: choices?.models } : {}), ...(handsOutTasks(worker) ? { teammates: choices?.teammates } : {}) }}
        current={{
          ...(takesSetting(worker, "model") ? { model: settingOf(worker, "model") ?? defaults?.model } : {}),
          ...(takesLook ? { icon: look.face, color: look.color } : {}),
          ...(takesSetting(worker, "avatar") ? { avatar: settingOf(worker, "avatar") ?? null } : {}),
          ...(worker.userSession === "none" ? {} : { userSession: worker.userSession }),
        }}
        logo={look.logo}
        workerId={worker.id}
        settings={worker.settings}
        onSave={async (edit) => {
          await workforce.edit({ id: worker.id, ...edit });
          close();
        }}
        onCancel={close}
      >
        {/* A reset closes the form: left open, it would hold the old name and instructions, and Save would put them back. */}
        {worker.edited ? (
          <ResetButton
            name={name}
            onReset={async () => {
              await workforce.reset(worker.id);
              close();
            }}
          />
        ) : null}
      </EditForm>
    </TeammateDialog>
  );
}
