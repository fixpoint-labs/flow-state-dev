/**
 * The teammate forms: hire one, or edit one's name, instructions and model.
 * A teammate from the lab's files keeps its core instructions: the edit form
 * shows them, read-only, and takes additional instructions, which its turns
 * read after the core ones. A teammate you hired keeps instructions you can
 * replace.
 * Each opens in a dialog over the page rather than in it, so a half-filled
 * form never pushes the conversation around. Esc, Cancel or a save closes the
 * dialog and puts focus back on the button that opened it.
 *
 * The list is where the sidebar shows the teammate, *Direct Reports* or *Sessions*: its `userSession`
 * setting, saved the same way as the model.
 *
 * Editing also picks the teammate's look: one of the bot faces and one of the
 * team colors, saved as its `icon` and `color` settings, or a picture, saved as
 * its `avatar`. A plugin's teammate can go back to the plugin's icon.
 *
 * The model is what the teammate's own replies run on: the teammate's setting,
 * saved through the roster's `settingsPatch` so the settings the page doesn't
 * show (Lead's `delegates`, its mixins) are left as they were.
 *
 * *Can hand tasks to* is which other teammates it files tasks for (`delegates-setting.tsx`).
 *
 * A plugin adds a part of either form with the `workerSettings` slot, and
 * stages values the form's one save writes with its own.
 */
import { UiFill } from "@flow-state-dev/app/react";
import { isSendKey, useSubmit } from "@flow-state-dev/react";
import { useCallback, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { EditWorkerInput, HireWorkerInput, RosterEntry, WorkerInstructions } from "@flow-state-dev/workforce/browser";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AppContext } from "../../flows/lab-context.mts";
import { errorText } from "@flow-state-dev/core/helpers";
import { BOT_AVATAR, isAvatarPicture } from "../../server/avatar.ts";
import { modelName, namesGateway, sameModel } from "../../server/model-list.ts";
import { ownEscape, useFocusReturn } from "@flow-state-dev/ui/components/dialog-focus.ts";
import { BOT_FACES, TEAMMATE_COLORS, pictureOf, type BotFace, type TeammateColor } from "../lib/looks";
import { avatarFromFile } from "../lib/picture-file";
import { WORKSTATION_KIT, usePluginFills } from "../lib/plugin-fills";
import { READY_ROLES } from "../lib/ready-roles";
import { cn } from "../lib/utils";
import { Avatar } from "./Avatar";
import { DelegatesSetting } from "./delegates-setting";
import type { WorkstationWorkerSettingsProps } from "./fill-props";

/** A model as the pickers show it: its name when we ship it, else its id without its maker or the account it names (`openrouter:acme/one` reads `one`). */
export const shortModelName = (model: string) => {
  const name = modelName(model);
  if (name !== model) return name;
  let rest = model;
  const colon = model.indexOf(":");
  const slash = model.indexOf("/");
  if (colon !== -1 && (slash === -1 || colon < slash)) rest = model.slice(colon + 1);
  return rest.slice(rest.lastIndexOf("/") + 1) || model;
};

/** What a teammate's settings fields choose from: the lab's models, with their routes, and the teammates it may hand tasks to. */
export type SettingsChoices = {
  models?: AppContext["models"];
  teammates?: readonly RosterEntry[];
};

/** A teammate's model, look (its bot's face, `icon`, its `color` and its picture, `avatar`) and list (`userSession`), as the form holds them. */
type Picked = { model?: string; icon?: BotFace; color?: TeammateColor; avatar?: string | null; userSession?: "ongoing" | "as-needed" };

/**
 * One dialog for a teammate form. Focus returns to the opener on close, and
 * Esc in it never counts toward the composer's Esc Esc stop.
 */
export function TeammateDialog({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode }) {
  const focus = useFocusReturn(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto border-border-strong bg-surface" onCloseAutoFocus={focus.onCloseAutoFocus} onEscapeKeyDown={ownEscape}>
        <DialogTitle className="text-base">{title}</DialogTitle>
        <DialogDescription className="text-sm text-text-2">{description}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function Shell({ label, error, children, onSubmit }: { label: string; error?: string; children: ReactNode; onSubmit: (e: FormEvent) => void }) {
  return (
    <form aria-label={label} onSubmit={onSubmit} className="flex flex-col gap-3 text-sm">
      {children}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Cmd+Enter (Ctrl+Enter) in a form's text box presses its submit button, so a
 * form that can't send yet (the button disabled) sends nothing. Plain Enter
 * stays a new line.
 */
function sendOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (!isSendKey(event)) return;
  event.preventDefault();
  const button = event.currentTarget.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (button && !button.disabled) button.click();
}

/** The forms' input, primary button and plain button: the Settings screen draws with them too. */
export const field = "rounded-sm border border-border-strong bg-card px-2 py-1.5";
export const primary = "rounded-sm bg-brand px-3 py-1.5 font-semibold text-brand-foreground disabled:opacity-40";
export const plain = "rounded-sm border border-border-strong px-3 py-1.5 hover:bg-accent";

/** A labelled field: the label above, a hint under it when there is one. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-text-2">{label}</span>
      {children}
      {hint === undefined ? null : <span className="text-xs text-text-3">{hint}</span>}
    </label>
  );
}

/**
 * The model field. A model with no key or gateway is listed but can't be
 * picked, its reason beside it. A current value the lab's list doesn't name is
 * kept, first, and the hint says what became of it.
 */
function SettingsFields({ who, choices, picked, onChange }: { who: string; choices: SettingsChoices; picked: Picked; onChange: (next: Picked) => void }) {
  const models = choices.models ?? [];
  const listed = picked.model === undefined || namesGateway(picked.model) ? undefined : models.find((m) => sameModel(m.id, picked.model!));
  const extraModel = picked.model !== undefined && listed === undefined;
  const hint = !extraModel
    ? `What ${who}'s own replies run on, from its next reply.`
    : namesGateway(picked.model)
      ? `${picked.model} names an account, which Settings chooses now, so ${who} runs on the team's model. Pick a model.`
      : `${picked.model} is turned off or not on the list in Settings, so ${who} can't answer. Pick another model.`;
  return (
    <>
      {models.length === 0 && picked.model === undefined ? null : (
        <Field label="Model" hint={hint}>
          <select aria-label={`Model for ${who}`} value={listed?.id ?? picked.model ?? ""} onChange={(e) => onChange({ ...picked, model: e.target.value })} className={field}>
            {extraModel ? <option value={picked.model}>{shortModelName(picked.model!)}</option> : null}
            {models.map((m) => (
              <option key={m.id} value={m.id} disabled={!m.available}>
                {shortModelName(m.id)} · {m.available ? `via ${m.via}` : m.reason}
              </option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}

/** Which of the sidebar's lists the teammate is in. */
function ListField({ who, picked, onChange }: { who: string; picked: Picked; onChange: (next: Picked) => void }) {
  return (
    <Field label="List" hint="Direct Reports is for a teammate you talk to all the time, Sessions for one you turn to now and then.">
      <select aria-label={`List for ${who}`} value={picked.userSession} onChange={(e) => onChange({ ...picked, userSession: e.target.value as Picked["userSession"] })} className={field}>
        <option value="ongoing">Direct Reports</option>
        <option value="as-needed">Sessions</option>
      </select>
    </Field>
  );
}

/** One choice in a picker of the look: a square button that says whether it is picked. */
const CHOICE = "grid place-items-center rounded-md p-0.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring";

/** What a pick in the look's fields changes. */
type LookPick = Pick<Picked, "icon" | "color" | "avatar">;

/**
 * The teammate's look: its picture or its bot's face, drawn in the color it has picked, and
 * its color. Each is a group of choices; the picked one is ringed. The pictures come first: its
 * plugin's icon (`logo`), which it wears until another is picked, and the one uploaded. A picture hides
 * the colors, which only a bot has. `avatar` is `undefined` for a teammate whose flow takes no picture.
 */
function LookFields({ who, face, color, avatar, logo, onChange }: { who: string; face?: BotFace; color?: TeammateColor; avatar?: string | null; logo?: string; onChange: (next: LookPick) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();
  // Kept while a face is picked, so the picture can be picked again.
  const [own, setOwn] = useState(typeof avatar === "string" && isAvatarPicture(avatar) ? avatar : undefined);
  const picture = pictureOf(avatar, logo);
  const upload = async (picked: File | undefined) => {
    if (picked === undefined) return;
    setProblem(undefined);
    try {
      const next = await avatarFromFile(picked);
      setOwn(next);
      onChange({ avatar: next });
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  const ring = (on: boolean) => cn(CHOICE, on ? "ring-2 ring-foreground" : "ring-1 ring-border hover:ring-border-strong");
  const drawn = { face: face ?? BOT_FACES[0], color: color ?? TEAMMATE_COLORS[0] };
  const pictures = [
    ...(logo === undefined ? [] : [{ label: "plugin logo", src: logo, avatar: null }]),
    ...(own === undefined ? [] : [{ label: "your picture", src: own, avatar: own }]),
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-xs font-medium text-text-2">Look</legend>
      {pictures.length === 0 && face === undefined ? null : (
        <div role="radiogroup" aria-label={`Face for ${who}`} className="flex flex-wrap gap-1">
          {avatar === undefined
            ? null
            : pictures.map((p) => (
                <button key={p.label} type="button" role="radio" aria-checked={avatar === p.avatar} aria-label={p.label} title={p.label} onClick={() => onChange({ avatar: p.avatar })} className={ring(avatar === p.avatar)}>
                  <Avatar look={{ ...drawn, picture: p.src }} />
                </button>
              ))}
          {face === undefined
            ? null
            : BOT_FACES.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={picture === undefined && f === face}
                  aria-label={f}
                  title={f}
                  onClick={() => onChange({ icon: f, ...(avatar === undefined ? {} : { avatar: logo === undefined ? null : BOT_AVATAR }) })}
                  className={ring(picture === undefined && f === face)}
                >
                  <Avatar look={{ ...drawn, face: f }} />
                </button>
              ))}
        </div>
      )}
      {avatar === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={() => file.current?.click()} className={plain}>
            {own === undefined ? "Upload a picture" : "Change picture"}
          </button>
          {/* With no faces to pick instead (a blank hire), the picture is taken back here. */}
          {face === undefined && own !== undefined ? (
            <button
              type="button"
              onClick={() => {
                setOwn(undefined);
                onChange({ avatar: null });
              }}
              className={plain}
            >
              Remove picture
            </button>
          ) : null}
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            aria-label={`Picture for ${who}`}
            className="hidden"
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              // The same file can be picked again.
              e.target.value = "";
            }}
          />
          {problem === undefined ? null : (
            <span role="alert" className="text-destructive">
              {problem}
            </span>
          )}
        </div>
      )}
      {color === undefined || picture !== undefined ? null : (
        <div role="radiogroup" aria-label={`Color for ${who}`} className="flex flex-wrap gap-1.5">
          {TEAMMATE_COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={c} title={c} onClick={() => onChange({ color: c })} className={ring(c === color)}>
              <span aria-hidden data-swatch={c} className="block size-5 rounded-[5px]" style={{ background: `var(--team-${c}-tile)` }} />
            </button>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** The settings a form changed from where it started: only those are sent. */
const changed = (start: Picked, now: Picked): Record<string, string | null> =>
  Object.fromEntries((["model", "icon", "color", "avatar", "userSession"] as const).filter((k) => now[k] !== undefined && now[k] !== start[k]).map((k) => [k, now[k]!]));

/** The `workstation` kit's slot a plugin adds a part of the forms with (`kit.mts`), and its reserved keys: none. */
const WORKER_SETTINGS = "workerSettings";
const NONE_RESERVED: readonly string[] = [];
/** The saved settings of a teammate not hired yet. */
const NOTHING_SAVED: Readonly<Record<string, unknown>> = {};

/** The plugins' parts of a teammate's form, in order. */
function PluginSettings(props: WorkstationWorkerSettingsProps) {
  const { fills } = usePluginFills(WORKER_SETTINGS, NONE_RESERVED, "worker setting", "");
  return fills.map((fill) => <UiFill key={fill.key} fill={fill} where={`${WORKSTATION_KIT}.${WORKER_SETTINGS}`} props={{ ...props }} />);
}

/** Where a hire's settings start: the lab's model, and the list a worker that doesn't say is in everywhere. */
const hireStart = (defaults: Picked): Picked => ({ ...defaults, avatar: null, userSession: "as-needed" });

/** The values the plugins' parts of a form staged, and the call that stages one: `undefined` takes it back. */
function useStaged() {
  const [staged, setStaged] = useState<Record<string, unknown>>({});
  const setSetting = useCallback((key: string, value: unknown) => setStaged(({ [key]: _was, ...rest }) => (value === undefined ? rest : { ...rest, [key]: value })), []);
  return { staged, setSetting };
}

/**
 * Hire a teammate: its name, the one line Lead reads to know when to ask it, its instructions and
 * model. It starts from a ready role, which fills those in but the model and brings a look to
 * pick from, or from blank; every field stays editable.
 */
export function HireForm({ onHire, onCancel, choices = {}, defaults = {} }: { onHire: (teammate: HireWorkerInput) => Promise<void>; onCancel: () => void; choices?: SettingsChoices; defaults?: Picked }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [instructions, setInstructions] = useState("");
  const [picked, setPicked] = useState<Picked>(() => hireStart(defaults));
  const [start, setStart] = useState<(typeof READY_ROLES)[number] | null>(null);
  const { staged, setSetting } = useStaged();
  const startFrom = (ready: (typeof READY_ROLES)[number] | null) => {
    setStart(ready);
    setName(ready?.name ?? "");
    setRole(ready?.description ?? "");
    setInstructions(ready?.instructions ?? "");
    setPicked({ ...picked, icon: ready?.icon ?? defaults.icon, color: ready?.color ?? defaults.color });
  };
  const { error, busy, submit } = useSubmit(() => {
    // Only a setting picked away from the lab's default is the teammate's own; left alone, it follows the lab's.
    // A ready role also brings the tools its instructions use; a blank hire gets none, as before.
    const settings = { ...changed(hireStart(defaults), picked), ...staged, ...(start === null ? {} : { tools: [...start.tools] }) };
    return onHire({ id: name.trim().toLowerCase(), description: role.trim(), instructions, ...(Object.keys(settings).length === 0 ? {} : { settings }) });
  });
  return (
    <Shell label="Hire a teammate" error={error} onSubmit={(e) => void submit(e)}>
      <div role="radiogroup" aria-label="Start from" className="flex flex-wrap gap-1.5">
        {[...READY_ROLES, null].map((ready) => (
          <button
            key={ready?.name ?? "blank"}
            type="button"
            role="radio"
            aria-checked={start === ready}
            onClick={() => startFrom(ready)}
            className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring", start === ready ? "border-foreground bg-accent" : "border-border-strong hover:bg-accent")}
          >
            {ready === null ? "Start blank" : <><Avatar look={{ face: ready.icon, color: ready.color }} size="sm" />{ready.name}</>}
          </button>
        ))}
      </div>
      <Field label="Name">
        <input aria-label="Teammate name" placeholder="e.g. tester" value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </Field>
      <Field label="Role">
        <input aria-label="Teammate role" placeholder="What it does, in one line" value={role} onChange={(e) => setRole(e.target.value)} className={field} />
      </Field>
      <Field label="Instructions">
        <textarea aria-label="Teammate instructions" placeholder="Its instructions" rows={4} value={instructions} onChange={(e) => setInstructions(e.target.value)} onKeyDown={sendOnShortcut} className={field} />
      </Field>
      <ListField who="the new teammate" picked={picked} onChange={setPicked} />
      <SettingsFields who="the new teammate" choices={choices} picked={picked} onChange={setPicked} />
      <DelegatesSetting teammates={choices.teammates ?? []} settings={staged} saved={NOTHING_SAVED} setSetting={setSetting} />
      <PluginSettings mode="hire" settings={staged} saved={NOTHING_SAVED} setSetting={setSetting} />
      {/* A ready role brings a face and a color to change; a blank hire gets the ones its id picks, or a picture. */}
      <LookFields key={start?.name ?? "blank"} who="the new teammate" face={picked.icon} color={picked.color} avatar={picked.avatar} onChange={(next) => setPicked((was) => ({ ...was, ...next }))} />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={plain}>
          Cancel
        </button>
        <button type="submit" disabled={busy || name.trim() === "" || role.trim() === ""} className={primary}>
          Hire
        </button>
      </div>
    </Shell>
  );
}

/**
 * Rename a teammate, change its instructions, or change its model. A blank
 * name clears it, so the list shows its id. Its next turn reads them; a turn
 * already running keeps the ones it started with.
 *
 * The instructions are read from the server (`instructions`, `undefined`
 * while they load). A teammate from the files (`fixed`) shows its core
 * instructions read-only and a box for additional instructions, filled with
 * what's saved: clearing it removes them. A teammate you hired shows its own
 * instructions in a box you can rewrite. Only a box you changed is sent.
 */
export function EditForm({
  name,
  onSave,
  onCancel,
  choices = {},
  current = {},
  logo,
  workerId,
  settings = NOTHING_SAVED,
  instructions,
  instructionsProblem,
  children,
}: {
  name: string;
  onSave: (edit: Omit<EditWorkerInput, "id">) => Promise<void>;
  onCancel: () => void;
  choices?: SettingsChoices;
  /** The teammate's model now (its own setting, else the lab's), its look and its list. */
  current?: Picked;
  /** The icon of the plugin it came with, which it wears until it is given another look. */
  logo?: string;
  /** Its worker id, and its settings as the roster shows them: what a plugin's part of the form reads. */
  workerId?: string;
  settings?: Readonly<Record<string, unknown>>;
  /** Its instructions as the server holds them, or `undefined` while they load. */
  instructions?: WorkerInstructions;
  /** Why its instructions couldn't be read, if they couldn't. */
  instructionsProblem?: string;
  /** More under the buttons: the reset, for an edited teammate. */
  children?: ReactNode;
}) {
  const [newName, setNewName] = useState(name);
  const savedOwn = instructions?.instructions ?? "";
  const savedAdded = instructions?.additionalInstructions ?? "";
  // A box you haven't typed in shows what's saved, even when that lands after the form opened.
  const [ownDraft, setOwn] = useState<string>();
  const [addedDraft, setAdded] = useState<string>();
  const own = ownDraft ?? savedOwn;
  const added = addedDraft ?? savedAdded;
  const [picked, setPicked] = useState<Picked>(current);
  const renamed = newName.trim() !== name;
  const { staged, setSetting } = useStaged();
  const settingsPatch = { ...changed(current, picked), ...staged };
  const settingsChanged = Object.keys(settingsPatch).length > 0;
  const ownChanged = instructions !== undefined && !instructions.fixed && own.trim() !== savedOwn.trim();
  const addedChanged = instructions !== undefined && added.trim() !== savedAdded.trim();
  const { error, busy, submit } = useSubmit(() =>
    onSave({
      ...(renamed ? { name: newName.trim() === "" ? null : newName.trim() } : {}),
      ...(ownChanged ? { instructions: own.trim() === "" ? null : own } : {}),
      ...(addedChanged ? { additionalInstructions: added.trim() === "" ? null : added } : {}),
      ...(settingsChanged ? { settingsPatch } : {}),
    }),
  );
  // A teammate you hired shows the additions box only once it has some (a fork of an edited file's teammate).
  const showAdded = instructions !== undefined && (instructions.fixed || savedAdded !== "");
  return (
    <Shell label={`Edit ${name}`} error={error} onSubmit={(e) => void submit(e)}>
      <Field label="Name">
        <input aria-label={`Name of ${name}`} value={newName} onChange={(e) => setNewName(e.target.value)} className={field} />
      </Field>
      {instructions === undefined ? (
        <p className="text-xs text-text-3">{instructionsProblem === undefined ? "Loading instructions…" : `Instructions can't be shown: ${instructionsProblem}`}</p>
      ) : instructions.fixed ? (
        <CoreInstructions name={name} text={instructions.instructions} />
      ) : (
        <Field label="Instructions">
          <textarea aria-label={`Instructions for ${name}`} placeholder={`What ${name} does, and how.`} rows={4} value={own} onChange={(e) => setOwn(e.target.value)} onKeyDown={sendOnShortcut} className={field} />
        </Field>
      )}
      {showAdded ? (
        <Field label="Additional instructions" hint={`Added after ${instructions!.fixed ? "the core" : "its"} instructions, from its next turn. Clear the box to remove them.`}>
          <textarea
            aria-label={`Additional instructions for ${name}`}
            placeholder={`Anything else ${name} should know or do.`}
            rows={4}
            value={added}
            onChange={(e) => setAdded(e.target.value)}
            onKeyDown={sendOnShortcut}
            className={field}
          />
        </Field>
      ) : null}
      {picked.icon === undefined || picked.color === undefined ? null : (
        <LookFields who={name} face={picked.icon} color={picked.color} avatar={picked.avatar} logo={logo} onChange={(look) => setPicked((was) => ({ ...was, ...look }))} />
      )}
      {picked.userSession === undefined ? null : <ListField who={name} picked={picked} onChange={setPicked} />}
      <SettingsFields who={name} choices={choices} picked={picked} onChange={setPicked} />
      <DelegatesSetting teammates={choices.teammates ?? []} workerId={workerId} settings={{ ...settings, ...staged }} saved={settings} setSetting={setSetting} />
      <PluginSettings mode="edit" workerId={workerId} settings={{ ...settings, ...staged }} saved={settings} setSetting={setSetting} />
      <div className="flex items-center justify-end gap-2">
        {children === undefined ? null : <div className="mr-auto">{children}</div>}
        <button type="button" onClick={onCancel} className={plain}>
          Cancel
        </button>
        <button type="submit" disabled={busy || (!renamed && !ownChanged && !addedChanged && !settingsChanged)} className={primary}>
          Save
        </button>
      </div>
    </Shell>
  );
}

/**
 * A file's teammate's core instructions, read-only and folded: the rules its
 * turns read first, which no edit replaces. Long text scrolls inside.
 */
function CoreInstructions({ name, text }: { name: string; text: string | null }) {
  return (
    <details className="rounded-sm border border-border">
      <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium text-text-2">Core instructions · can't be changed</summary>
      <div role="region" aria-label={`Core instructions for ${name}`} className="max-h-48 overflow-y-auto border-t border-border px-2 py-1.5 text-xs whitespace-pre-wrap text-text-2">
        {text ?? `${name} has no core instructions.`}
      </div>
    </details>
  );
}
