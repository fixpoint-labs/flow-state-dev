/**
 * *Install plugin*, as a dialog over the Plugins screen: on the left, a plugin pack or (on this
 * machine's own server) a git address; on the right, the app kit's `PluginApproval` over exactly
 * what its Approve makes: the changes waiting on the Plugins screen, then the staged tree's install
 * (its full hash, each plugin it pulls in with its hash and files, each library, and a switch per
 * install script, off until allowed). Approve is the one Apply, by the hashes shown, through
 * `usePluginChanges`; Discard drops the staged install and leaves the waiting changes where they
 * were. Closing the dialog forgets what it previewed.
 */
import { CheckIcon, PackageIcon, ShieldCheckIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PLUGIN_PACK_EXTENSION, PluginApproval, type PluginChange, type PluginChangeSteps } from "@flow-state-dev/app/react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "../lib/utils";
import { field, plain } from "./TeammateForms";

type Install = Extract<PluginChange, { kind: "install" }>;

export interface InstallPluginDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly steps: PluginChangeSteps;
  /** Whether a git address may be staged: the server is this machine's own. */
  readonly canStageGit: boolean;
  /** Open at what another window staged: preview it on mount. */
  readonly openPreview: boolean;
  /** The other changes waiting for approval: shown in the approval and made with the install, before one restart. */
  readonly waiting: readonly PluginChange[];
  readonly busy: boolean;
  /** Why the last step or approval stopped. */
  readonly problem: string | undefined;
  /** Run a step with the screen busy, its failure shown. */
  readonly onBusy: (work: () => Promise<void>) => Promise<void>;
  /** Make `changes`, the waiting ones and then the install, exactly as the approval showed them. */
  readonly onApprove: (changes: readonly PluginChange[]) => void;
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

  // A closed dialog keeps no preview: a reopen starts from the pack or address again.
  const openChange = (next: boolean) => {
    if (!next) {
      setInstall(undefined);
      setPack(undefined);
      setGit("");
    }
    onOpenChange(next);
  };
  // Exactly what Approve makes, in order: the approval draws this list and nothing else is applied.
  const changes: readonly PluginChange[] = install === undefined ? [] : [...waiting, install];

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
    <Dialog open={open} onOpenChange={openChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <div className="border-b border-border px-6 pt-5 pb-4">
          <DialogTitle className="text-lg">Install a plugin</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-text-2">
            Choose a plugin pack or a git address. You see everything it brings before anything changes.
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
              <>
                <p className="text-sm text-text-3">{busy ? "Reading what was staged…" : "Choose a pack or type a git address. Its tree, what it pulls in and its libraries show here."}</p>
                {problem === undefined ? null : (
                  <p role="alert" data-plugin-problem="" className="mt-3 text-sm whitespace-pre-wrap text-destructive">
                    {problem}
                  </p>
                )}
              </>
            ) : (
              <PluginApproval
                changes={changes}
                busy={busy}
                problem={problem}
                restarts
                appName="Workstation"
                onApprove={() => onApprove(changes)}
                onDiscard={() => openChange(false)}
                // Only the install's script switches change here; the waiting changes are the screen's.
                onChange={(changed) => changed.kind === "install" && setInstall(changed)}
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
