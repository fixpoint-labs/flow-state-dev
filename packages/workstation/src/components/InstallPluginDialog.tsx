/**
 * *Install plugin*, as a dialog over the Plugins screen: on the left, a plugin pack or (on this
 * machine's own server) a git address; on the right, what the staged tree is before anything
 * changes: its name, version and hash, the plugins and libraries it brings, a switch for each
 * install script (off by default), and its files. *Install and restart* is the one Apply, by the
 * hash shown, through `usePluginChanges`; Cancel changes nothing. A draft Plugin Builder wrote
 * (opened here from its card) shows in the app kit's `PluginApproval`, which holds its reach tick.
 */
import { AlertTriangleIcon, CheckIcon, FileIcon, PackageIcon, PuzzleIcon, ShieldCheckIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PLUGIN_PACK_EXTENSION, PluginApproval, type PluginChange, type PluginChangeSteps } from "@flow-state-dev/app/react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { titleOf } from "../lib/roster";
import { cn } from "../lib/utils";
import { field, plain, primary } from "./TeammateForms";
import { Toggle } from "./Toggle";

type Install = Extract<PluginChange, { kind: "install" }>;

/** How many of a tree's files show before *more*. */
const FILES_SHOWN = 4;

export interface InstallPluginDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly steps: PluginChangeSteps;
  /** Whether a git address may be staged: the server is this machine's own. */
  readonly canStageGit: boolean;
  /** Open at what another window staged: preview it on mount. */
  readonly openPreview: boolean;
  /** The other changes waiting for approval: approving the install makes them too, before one restart. */
  readonly waiting: readonly PluginChange[];
  readonly busy: boolean;
  /** Why the last step or approval stopped. */
  readonly problem: string | undefined;
  /** Run a step with the screen busy, its failure shown. */
  readonly onBusy: (work: () => Promise<void>) => Promise<void>;
  readonly onApprove: (install: Install) => void;
}

/** A byte count as the pack's card says it. */
const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function InstallPluginDialog({ open, onOpenChange, steps, canStageGit, openPreview, waiting, busy, problem, onBusy, onApprove }: InstallPluginDialogProps) {
  const [install, setInstall] = useState<Install>();
  const [pack, setPack] = useState<{ name: string; size: number }>();
  const [git, setGit] = useState("");
  const packInput = useRef<HTMLInputElement>(null);

  // The staged tree another window requested, previewed on open. A remount (StrictMode's) aborts the
  // first preview's wait, so each mount asks again and a cancelled one's error is dropped.
  useEffect(() => {
    if (!openPreview) return;
    let mounted = true;
    void onBusy(async () => {
      try {
        const shown = await steps.stagedInstall();
        if (mounted) setInstall(shown);
      } catch (error) {
        if (mounted) throw error;
      }
    });
    return () => {
      mounted = false;
    };
  }, [openPreview]);

  const upload = (file: File) =>
    onBusy(async () => {
      setInstall(undefined);
      setPack({ name: file.name, size: file.size });
      await steps.upload(file);
      setInstall(await steps.stagedInstall());
    });
  const fetchGit = (address: string) =>
    onBusy(async () => {
      setInstall(undefined);
      setPack(undefined);
      await steps.stage({ git: address });
      setInstall(await steps.stagedInstall());
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <div className="border-b border-border px-6 pt-5 pb-4">
          <DialogTitle className="text-lg">Install a plugin</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-text-2">
            Choose a plugin pack or a git address. You see what it brings before anything changes.
          </DialogDescription>
        </div>
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex flex-col gap-4 overflow-y-auto border-border p-6 md:border-r">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-text-2">Plugin pack</span>
              {pack === undefined ? (
                <button type="button" disabled={busy} onClick={() => packInput.current?.click()} className="flex items-center gap-3 rounded-lg border border-dashed border-border-strong px-4 py-4 text-left text-sm text-text-2 hover:bg-accent">
                  <UploadIcon aria-hidden className="size-4 shrink-0" />
                  Choose a plugin pack ({PLUGIN_PACK_EXTENSION})
                </button>
              ) : (
                <>
                  <div className="flex items-center gap-3 rounded-lg border border-border-strong bg-card px-4 py-3">
                    <PackageIcon aria-hidden className="size-4 shrink-0 text-text-2" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs font-medium text-foreground">{pack.name}</p>
                      <p className="text-xs text-text-3">{sizeOf(pack.size)} · opened just now</p>
                    </div>
                    {install !== undefined ? <CheckIcon aria-label="Read" className="size-4 shrink-0 text-success" /> : null}
                  </div>
                  <button type="button" disabled={busy} onClick={() => packInput.current?.click()} className={cn(plain, "flex items-center gap-1.5 self-start bg-card text-xs")}>
                    <UploadIcon aria-hidden className="size-3.5" />
                    Choose another pack
                  </button>
                </>
              )}
              <input
                ref={packInput}
                type="file"
                hidden
                aria-label="Plugin pack"
                accept={PLUGIN_PACK_EXTENSION}
                disabled={busy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file !== undefined) void upload(file);
                }}
              />
            </div>
            {canStageGit ? (
              <>
                <div aria-hidden className="flex items-center gap-3 text-xs text-text-3">
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>
                <form
                  className="flex flex-col gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (git.trim() !== "") void fetchGit(git.trim());
                  }}
                >
                  <label htmlFor="install-plugin-git" className="text-xs font-medium text-text-2">
                    Git address
                  </label>
                  <div className="flex gap-2">
                    <input id="install-plugin-git" name="git" value={git} disabled={busy} placeholder="https://… or git@…" onChange={(e) => setGit(e.target.value)} className={cn(field, "min-w-0 flex-1 font-mono text-xs")} />
                    <button type="submit" disabled={busy || git.trim() === ""} className={cn(plain, "bg-card text-xs")}>
                      Fetch
                    </button>
                  </div>
                  <p className="text-xs text-text-3">Fetched with this machine's own git login. Leave passwords and tokens out of the address.</p>
                </form>
              </>
            ) : null}
            <p className="mt-auto flex items-start gap-2 rounded-lg border border-border px-3 py-2.5 text-xs text-text-2">
              <ShieldCheckIcon aria-hidden className="mt-px size-3.5 shrink-0 text-success" />
              <span>{install?.scope === "user" ? <><span className="font-medium text-foreground">Installs into your own plugins.</span> They follow you to every folder.</> : <><span className="font-medium text-foreground">Installs into this folder.</span> It is trusted.</>}</span>
            </p>
          </div>
          <div className="min-h-0 overflow-y-auto p-6">
            {install === undefined ? (
              <p className="text-sm text-text-3">{busy ? "Reading what was staged…" : "Choose a pack or type a git address. Its name, what it needs and its files show here."}</p>
            ) : install.draft !== undefined ? (
              <PluginApproval changes={[install]} busy={busy} problem={problem} restarts appName="Workstation" onApprove={() => onApprove(install)} onDiscard={() => onOpenChange(false)} onChange={(changed) => changed.kind === "install" && setInstall(changed)} />
            ) : (
              <Preview install={install} busy={busy} onChange={setInstall} />
            )}
          </div>
        </div>
        {install?.draft !== undefined ? null : (
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-6 py-4">
            <p className="flex min-w-0 flex-1 items-start gap-2 text-xs text-text-2">
              <AlertTriangleIcon aria-hidden className="mt-px size-3.5 shrink-0 text-attention" />
              <span>
                Plugin code runs on this machine, with your rights, once Workstation restarts.
                {waiting.length === 0 ? null : ` The ${waiting.length === 1 ? "change" : `${waiting.length} changes`} waiting on the Plugins screen ${waiting.length === 1 ? "is" : "are"} made too.`}
              </span>
            </p>
            {problem === undefined ? null : (
              <p role="alert" data-plugin-problem="" className="basis-full text-xs whitespace-pre-wrap text-destructive">
                {problem}
              </p>
            )}
            <button type="button" className={cn(plain, "bg-card")} disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </button>
            <button type="button" data-approve="" className={primary} disabled={busy || install === undefined} onClick={() => install !== undefined && onApprove(install)}>
              {busy && install !== undefined ? "Installing…" : "Install and restart"}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A heading over one part of the preview. */
function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-5 first:mt-0">
      <h3 className="mb-2 flex items-baseline gap-2 text-xs font-medium tracking-wide text-text-2 uppercase">
        {title}
        {note === undefined ? null : <span className="tracking-normal text-text-3 normal-case">{note}</span>}
      </h3>
      {children}
    </section>
  );
}

/** What a staged pack or git address is: its name and hash, what it needs, its install scripts, its files. */
function Preview({ install, busy, onChange }: { install: Install; busy: boolean; onChange: (next: Install) => void }) {
  const [allFiles, setAllFiles] = useState(false);
  const dependencies = install.dependencies ?? [];
  const libraries = install.libraries ?? [];
  const scripts = install.scripts ?? [];
  // Each tree it enables whose libraries carry an install script: its own, then each it pulls in.
  const scripted = [{ name: install.name, libraries }, ...dependencies.map((dependency) => ({ name: dependency.name, libraries: dependency.libraries ?? [] }))]
    .map((tree) => ({ name: tree.name, run: tree.libraries.filter((library) => library.installScript) }))
    .filter((tree) => tree.run.length > 0);
  const files = allFiles ? install.files : install.files.slice(0, FILES_SHOWN);
  return (
    <div data-plugin-preview={install.name} data-change-kind="install" data-plugin={install.name}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-md border border-border bg-card text-text-2">
          {install.icon === undefined ? <PuzzleIcon data-plugin-icon="none" className="size-6" /> : <img src={install.icon} alt="" data-plugin-icon="own" className="size-6 rounded-sm" />}
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-2">
            <span className="text-lg font-semibold text-foreground">{titleOf(install.name)}</span>
            <span className={cn("rounded-sm px-1.5 py-0.5 text-xs font-medium", install.replaces === undefined ? "bg-success-soft text-success-text" : "bg-accent text-text-2")}>{install.replaces === undefined ? "New" : "Replaces the installed one"}</span>
          </p>
          <p className="font-mono text-xs text-text-3" data-hash={install.hash}>
            {install.name} · {install.version} · tree {install.hash.slice(0, 8)}
          </p>
          <p className="truncate text-xs text-text-3">From {install.source}</p>
        </div>
      </div>

      <div className="mt-5">
        <Part title="What it needs">
          <ul className="flex flex-col gap-1 text-sm text-text-2">
            {dependencies.map((dependency) => (
              <li key={dependency.name} data-dependency={dependency.name}>
                {dependency.turnsOn ? "Turns on" : "Pulls in"} <span className="font-medium text-foreground">{titleOf(dependency.name)}</span> {dependency.version}, needed by {dependency.pulledInBy.map(titleOf).join(", ")}.{" "}
                {/* Each tree Apply enables is named by its hash, as the plugin's own is. */}
                <span data-hash={dependency.hash} className="font-mono text-xs text-text-3">
                  tree {dependency.hash.slice(0, 8)}
                </span>
              </li>
            ))}
            {(install.waiting ?? []).map(({ name, by }) => (
              <li key={`waiting:${name}`} data-waiting={name} className="text-warning-text">
                {titleOf(by)} needs {titleOf(name)}, which isn't installed and on: it won't load until it is.
              </li>
            ))}
            <li>
              {dependencies.length === 0 && (install.waiting ?? []).length === 0 ? "Nothing else to install. " : ""}
              {libraries.length === 0 ? "It brings no libraries." : `Its lockfile brings ${libraries.length} ${libraries.length === 1 ? "library" : "libraries"} after you approve.`}
            </li>
          </ul>
          {scripted.map((tree) => (
            <div key={tree.name} data-scripts-switch={tree.name} className="mt-3 flex items-start gap-3 rounded-lg border border-border-strong px-3 py-2.5">
              <AlertTriangleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-attention" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">
                  {tree.run.length === 1 ? "One library runs an install script" : `${tree.run.length} libraries run install scripts`}
                  {tree.name === install.name ? "." : ` in ${titleOf(tree.name)}.`}
                </p>
                <p className="text-xs text-text-2">
                  {tree.run.map((library) => library.name).join(", ")} ·{" "}
                  {install.safeMode === true ? "safe mode is on, so it stays off unless you allow it." : "safe mode is off, so every install script runs."}
                </p>
              </div>
              {install.safeMode === true ? (
                <Toggle
                  on={scripts.includes(tree.name)}
                  label={`Allow install scripts for ${tree.name}`}
                  disabled={busy}
                  onChange={(allow) => onChange({ ...install, scripts: allow ? [...scripts, tree.name] : scripts.filter((name) => name !== tree.name) })}
                />
              ) : null}
            </div>
          ))}
        </Part>
        <Part title={`${install.files.length} ${install.files.length === 1 ? "file" : "files"}`} note={install.replaces === undefined ? "all new, nothing replaced" : "in place of the installed tree"}>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {files.map((file) => (
              <li key={file.path} data-file={file.path} className="flex items-center gap-2 px-3 py-1.5">
                <FileIcon aria-hidden className="size-3.5 shrink-0 text-text-3" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{file.path}</span>
                <span className="text-xs text-success-text">added</span>
              </li>
            ))}
            {install.files.length > FILES_SHOWN ? (
              <li>
                <button type="button" data-more-files="" onClick={() => setAllFiles((was) => !was)} className="w-full px-3 py-1.5 text-left text-xs text-text-2 hover:bg-accent">
                  {allFiles ? "Show fewer" : `+ ${install.files.length - FILES_SHOWN} more files`}
                </button>
              </li>
            ) : null}
          </ul>
        </Part>
      </div>
    </div>
  );
}
