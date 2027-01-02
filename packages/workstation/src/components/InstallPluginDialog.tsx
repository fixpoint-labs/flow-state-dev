/**
 * *Install plugin*, as a dialog over the Plugins screen: on the left, plugin packs (several at once)
 * or (on this machine's own server) a git address, and the installs already waiting; on the right,
 * the app kit's `PluginApproval` over exactly what its Approve makes: every change waiting, each
 * install with its full hash, each plugin it pulls in with its hash and files, each library, and a
 * switch per install script, off until allowed. Approve is the one Apply, by the hashes shown,
 * through `usePluginChanges`, then one restart.
 *
 * A pack picked here joins the screen's batch once it is read, so more can be added to it, and
 * closing the dialog leaves it waiting in the bar. Discard drops the installs and leaves the other
 * waiting changes where they were. A pack that doesn't read is named with why; the others go on.
 */
import { PackageIcon, ShieldCheckIcon, UploadIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PLUGIN_PACK_EXTENSION, PluginApproval, type PluginChange, type PluginChangeSteps } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { titleOf } from "../lib/roster";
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
  /** Every change waiting for approval, installs included: the approval draws this list, and nothing else is applied. */
  readonly batch: readonly PluginChange[];
  /** An install joins the batch, or takes the place of the one there for its plugin. */
  readonly onQueue: (install: Install) => void;
  /** One install leaves the batch. */
  readonly onDrop: (install: Install) => void;
  /** Every install leaves the batch. */
  readonly onDiscard: () => void;
  readonly busy: boolean;
  /** Why the last step or approval stopped. */
  readonly problem: string | undefined;
  /** Run a step with the screen busy, its failure shown. */
  readonly onBusy: (work: () => Promise<void>) => Promise<void>;
  /** Make the batch's changes, exactly as the approval showed them. */
  readonly onApprove: () => void;
}

/** A byte count as the pack's card says it. */
const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Where an install came from, as its row says it: a picked pack's file name and size, Workstation's own folder, else its source. */
const fromWords = ({ from, source }: Install) => (from instanceof File ? `${from.name} · ${sizeOf(from.size)}` : from !== undefined && "offered" in from ? "From Workstation's own plugins" : source);

export function InstallPluginDialog({ open, onOpenChange, steps, canStageGit, openPreview, batch, onQueue, onDrop, onDiscard, busy, problem, onBusy, onApprove }: InstallPluginDialogProps) {
  const [reading, setReading] = useState<string>();
  const [unread, setUnread] = useState<readonly { name: string; reason: string }[]>([]);
  const [git, setGit] = useState("");
  const packInput = useRef<HTMLInputElement>(null);
  const installs = batch.filter((change) => change.kind === "install");
  // What another window staged is only in the server's one slot, which reading another plugin would replace.
  const held = installs.some((install) => install.from === undefined);

  // The staged tree another window requested, previewed on open. A remount (StrictMode's) aborts the
  // first preview's wait, so each mount asks again and a cancelled one's error is dropped.
  useEffect(() => {
    if (!openPreview) return;
    let mounted = true;
    void onBusy(async () => {
      try {
        const shown = await steps.stagedInstall();
        if (mounted) onQueue(shown);
      } catch (error) {
        if (mounted) throw error;
      }
    });
    return () => {
      mounted = false;
    };
  }, [openPreview]);

  const openChange = (next: boolean) => {
    if (!next) {
      setUnread([]);
      setGit("");
    }
    onOpenChange(next);
  };

  /** Read each pack in turn, since the server stages one at a time; one that doesn't read is named, and the rest go on. */
  const addPacks = (files: readonly File[]) =>
    onBusy(async () => {
      setUnread([]);
      for (const [at, file] of files.entries()) {
        setReading(files.length === 1 ? file.name : `${file.name} (${at + 1} of ${files.length})`);
        try {
          onQueue(await steps.stagedInstall(file));
        } catch (error) {
          setUnread((before) => [...before, { name: file.name, reason: errorText(error) }]);
        }
      }
      setReading(undefined);
    });
  const addGit = (address: string) =>
    onBusy(async () => {
      setUnread([]);
      onQueue(await steps.stagedInstall({ git: address }));
      setGit("");
    });

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <div className="border-b border-border px-6 pt-5 pb-4">
          <DialogTitle className="text-lg">Install plugins</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-text-2">
            Choose one or more plugin packs, or a git address. You see everything each one brings before anything changes, and one restart installs them all.
          </DialogDescription>
        </div>
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex flex-col gap-4 overflow-y-auto border-border p-6 md:border-r">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-text-2">Plugin packs</span>
              {installs.length === 0 ? null : (
                <ul aria-label="To install" className="flex flex-col gap-1.5">
                  {installs.map((install) => (
                    <li key={`${install.scope}/${install.name}`} className="flex items-center gap-3 rounded-lg border border-border-strong bg-card px-3 py-2">
                      <PackageIcon aria-hidden className="size-4 shrink-0 text-text-2" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">
                          {titleOf(install.name)} {install.version}
                        </p>
                        <p className="truncate text-xs text-text-3">{fromWords(install)}</p>
                      </div>
                      <button type="button" aria-label={`Don't install ${titleOf(install.name)}`} disabled={busy} onClick={() => onDrop(install)} className="flex size-6 shrink-0 items-center justify-center rounded-md text-text-2 hover:bg-accent hover:text-foreground">
                        <XIcon aria-hidden className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" disabled={busy || held} onClick={() => packInput.current?.click()} className="flex items-center gap-3 rounded-lg border border-dashed border-border-strong px-4 py-4 text-left text-sm text-text-2 hover:bg-accent disabled:opacity-60">
                <UploadIcon aria-hidden className="size-4 shrink-0" />
                {installs.length === 0 ? `Choose plugin packs (${PLUGIN_PACK_EXTENSION})` : "Add more packs"}
              </button>
              {held ? <p className="text-xs text-text-3">Approve or discard this one before you add another.</p> : null}
              {unread.length === 0 ? null : (
                <ul role="alert" className="flex flex-col gap-1.5 text-xs text-destructive">
                  {unread.map(({ name, reason }, at) => (
                    <li key={at} data-pack-unread={name} className="break-words whitespace-pre-wrap">
                      <span className="font-medium">{name}</span> wasn't added: {reason}
                    </li>
                  ))}
                </ul>
              )}
              <input
                ref={packInput}
                type="file"
                hidden
                multiple
                aria-label="Plugin packs"
                accept={PLUGIN_PACK_EXTENSION}
                disabled={busy || held}
                onChange={(event) => {
                  const files = [...(event.currentTarget.files ?? [])];
                  event.currentTarget.value = "";
                  if (files.length > 0) void addPacks(files);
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
                    if (git.trim() !== "") void addGit(git.trim());
                  }}
                >
                  <label htmlFor="install-plugin-git" className="text-xs font-medium text-text-2">
                    Git address
                  </label>
                  <div className="flex gap-2">
                    <input id="install-plugin-git" name="git" value={git} disabled={busy || held} placeholder="https://… or git@…" onChange={(e) => setGit(e.target.value)} className={cn(field, "min-w-0 flex-1 font-mono text-xs")} />
                    <button type="submit" disabled={busy || held || git.trim() === ""} className={cn(plain, "bg-card text-xs")}>
                      Fetch
                    </button>
                  </div>
                  <p className="text-xs text-text-3">Fetched with this machine's own git login. Leave passwords and tokens out of the address.</p>
                </form>
              </>
            ) : null}
            <p className="mt-auto flex items-start gap-2 rounded-lg border border-border px-3 py-2.5 text-xs text-text-2">
              <ShieldCheckIcon aria-hidden className="mt-px size-3.5 shrink-0 text-success" />
              <span>{installs.length > 0 && installs.every((install) => install.scope === "user") ? <><span className="font-medium text-foreground">Installs into your own plugins.</span> They follow you to every folder.</> : <><span className="font-medium text-foreground">Installs into this folder.</span> It is trusted.</>}</span>
            </p>
          </div>
          <div className="min-h-0 overflow-y-auto p-6">
            {installs.length === 0 ? (
              <>
                <p className="text-sm text-text-3">{reading !== undefined ? `Reading ${reading}…` : busy ? "Reading what was staged…" : "Choose packs or type a git address. Each one's files, what it pulls in and its libraries show here."}</p>
                {problem === undefined ? null : (
                  <p role="alert" data-plugin-problem="" className="mt-3 text-sm whitespace-pre-wrap text-destructive">
                    {problem}
                  </p>
                )}
              </>
            ) : (
              <>
              {reading === undefined ? null : <p role="status" className="mb-3 text-sm text-text-3">Reading {reading}…</p>}
              <PluginApproval
                changes={batch}
                busy={busy}
                problem={problem}
                restarts
                appName="Workstation"
                onApprove={onApprove}
                onDiscard={() => {
                  onDiscard();
                  openChange(false);
                }}
                // An install's script switches are all that change here.
                onChange={(changed) => changed.kind === "install" && onQueue(changed)}
              />
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
