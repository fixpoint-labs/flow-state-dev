/**
 * The Kits screen: every kit the app folder holds, on or off, and the ways one arrives. A kit is a
 * card: what it adds, where it came from, a switch that turns it on or off, *Export* (the kit packed
 * as a `.teammates-kit` file to send) and *Remove*. *Install a kit…* takes a file (so does a file
 * dropped on the page, or opened with the Mac app) and shows what it adds, what it replaces, and
 * that its code runs with your permissions, before anything is written: as `teammates kit add`
 * does. *New kit* makes one in `kits/` to change in an editor. Every change applies on a restart.
 */
import { BlocksIcon, CodeIcon, DownloadIcon, LayoutPanelLeftIcon, PlusIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useView } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useAppClient } from "../app";
import { adminKitsView, KIT_DOWNLOADS_PATH } from "../../server/admin-ref.ts";
import { base64Of, KIT_FILE_EXTENSION, KIT_OFFERED, takeOfferedKit } from "../lib/incoming-kit";
import { cn } from "../lib/utils";
import { useKitScreens } from "./kit-ui/screens";
import { ScreenFrame, ScreenSection, useAdminAction } from "./AppScreen";
import { Field, field, plain, primary } from "./TeammateForms";

type Kit = NonNullable<ReturnType<typeof useView<typeof adminKitsView>>["value"]>[number];
type Contents = NonNullable<Kit["contents"]>;

/** What `inspectKit` answers: the file's manifest, what it adds, and what it replaces. */
interface KitFileInfo {
  readonly manifest: { name: string; version: string; description: string; author?: string };
  readonly sha256: string;
  readonly files: readonly string[];
  readonly contents: Contents;
  readonly replaces: { version: string; author?: string } | null;
}

/** The largest file the page sends; the server says the same. */
const MAX_PAGE_KIT_BYTES = 5 * 1024 * 1024;

export function KitsScreen({ onOpenPage }: { onOpenPage: (screen: string) => void }) {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminKitsView, {}, { client, pollIntervalMs });
  const screens = useKitScreens();
  const inspectKit = useAdminAction<KitFileInfo>("inspectKit");
  const installKit = useAdminAction("installKit");
  const setKitEnabled = useAdminAction("setKitEnabled");
  const removeKit = useAdminAction("removeKit");
  const picker = useRef<HTMLInputElement>(null);
  const [incoming, setIncoming] = useState<{ file: string; info?: KitFileInfo; problem?: string; installing?: boolean }>();
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<string>();

  const inspect = async (file: File) => {
    setProblem(undefined);
    if (!file.name.endsWith(KIT_FILE_EXTENSION)) return setIncoming({ file: file.name, problem: `${file.name} isn't a kit: a kit file ends in ${KIT_FILE_EXTENSION}.` });
    if (file.size > MAX_PAGE_KIT_BYTES) return setIncoming({ file: file.name, problem: `${file.name} is larger than the page takes (5 MB). Install it with: teammates kit add ${file.name}` });
    setIncoming({ file: file.name });
    try {
      setIncoming({ file: file.name, info: await inspectKit({ base64: await base64Of(file) }) });
    } catch (error) {
      setIncoming({ file: file.name, problem: errorText(error) });
    }
  };
  // A file offered from elsewhere (dropped on the page, or from the Mac app), now and while open.
  useEffect(() => {
    const take = () => {
      const file = takeOfferedKit();
      if (file !== undefined) void inspect(file);
    };
    take();
    window.addEventListener(KIT_OFFERED, take);
    return () => window.removeEventListener(KIT_OFFERED, take);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `inspect` reads only stable setters and the admin call.
  }, []);

  const install = async () => {
    if (incoming?.info === undefined) return;
    setIncoming({ ...incoming, installing: true });
    try {
      await installKit({ sha256: incoming.info.sha256 });
      setIncoming(undefined);
      read.refresh();
    } catch (error) {
      setIncoming({ ...incoming, installing: false, problem: errorText(error) });
    }
  };
  const change = async (call: (input: unknown) => Promise<unknown>, input: unknown) => {
    setProblem(undefined);
    try {
      await call(input);
      read.refresh();
    } catch (error) {
      setProblem(errorText(error));
    }
  };

  const kits = read.value;
  return (
    <ScreenFrame
      title="Kits"
      description="A kit adds teammates, skills, tools and screens. Turn one off to keep it without running it."
      actions={
        <div className="flex shrink-0 gap-2">
          <button type="button" className={cn(plain, "flex items-center gap-1.5 text-sm")} onClick={() => setCreating((open) => !open)} aria-expanded={creating}>
            <PlusIcon aria-hidden className="size-4" /> New kit
          </button>
          <button type="button" className={cn(primary, "flex items-center gap-1.5 text-sm")} onClick={() => picker.current?.click()}>
            <UploadIcon aria-hidden className="size-4" /> Install a kit…
          </button>
          <input
            ref={picker}
            type="file"
            accept={KIT_FILE_EXTENSION}
            aria-label="Kit file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file !== undefined) void inspect(file);
            }}
          />
        </div>
      }
    >
      {incoming === undefined ? null : <IncomingKit incoming={incoming} onInstall={() => void install()} onCancel={() => setIncoming(undefined)} />}
      {creating ? <NewKit onMade={() => { setCreating(false); read.refresh(); }} onCancel={() => setCreating(false)} /> : null}
      {problem === undefined ? null : (
        <p role="alert" className="text-sm whitespace-pre-wrap text-destructive">
          {problem}
        </p>
      )}
      {kits === undefined ? (
        <p className="text-sm text-text-3">{read.stale ? `The kits didn't load: ${read.failure?.message ?? "no answer"}` : "Loading…"}</p>
      ) : (
        <ul aria-label="Installed kits" className="flex flex-col gap-3">
          {kits.map((kit) => (
            <li key={kit.name}>
              <KitCard
                kit={kit}
                pages={screens.pages.filter((p) => p.kit === kit.name)}
                onOpenPage={onOpenPage}
                onEnabled={(enabled) => void change(setKitEnabled, { name: kit.name, enabled })}
                onRemove={() => {
                  if (window.confirm(`Remove ${kit.name}? Its folder, kits/${kit.name}, is deleted. Export it first to keep a copy.`)) void change(removeKit, { name: kit.name });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-text-3">Kits run code on this machine with your permissions. Install kits only from people you trust. Drop a {KIT_FILE_EXTENSION} file anywhere on the page to install it.</p>
    </ScreenFrame>
  );
}

function KitCard({ kit, pages, onOpenPage, onEnabled, onRemove }: { kit: Kit; pages: readonly { key: string; label: string }[]; onOpenPage: (screen: string) => void; onEnabled: (enabled: boolean) => void; onRemove: () => void }) {
  const from = kit.builtIn ? "Built in" : kit.installed?.sha256 ? `Installed ${new Date(kit.installed.at).toLocaleDateString()}` : "Made here";
  return (
    <article aria-label={kit.name} data-kit={kit.name} className={cn("rounded-lg border border-border bg-surface p-4 shadow-(--shadow-card)", !kit.enabled && "opacity-70")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-foreground">
            {kit.manifest?.name ?? kit.name}
            {kit.manifest === null ? null : <span className="font-mono text-xs font-normal text-text-3">{kit.manifest.version}</span>}
            <span className="text-xs font-normal text-text-3">{from}</span>
            {kit.manifest?.author === undefined ? null : <span className="text-xs font-normal text-text-3">by {kit.manifest.author}</span>}
          </h2>
          {kit.manifest === null ? null : <p className="mt-1 text-sm text-text-2">{kit.manifest.description}</p>}
        </div>
        <Switch label={`Run ${kit.name}`} on={kit.enabled} onChange={onEnabled} />
      </div>
      {kit.contents === null ? null : <ContentsLine contents={kit.contents} />}
      {kit.problem === null ? null : (
        <p role="alert" className="mt-3 rounded-sm border border-danger/40 bg-danger/10 px-2 py-1.5 text-xs whitespace-pre-wrap text-danger">
          Can't run: {kit.problem}
        </p>
      )}
      {kit.screens !== null && "error" in kit.screens ? (
        <p role="alert" className="mt-3 rounded-sm border border-warning-line bg-warning-soft px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-warning-text">
          Its screens didn't build: {kit.screens.error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {pages.map((page) => (
          <button key={page.key} type="button" className={cn(plain, "flex items-center gap-1.5")} onClick={() => onOpenPage(page.key)}>
            <LayoutPanelLeftIcon aria-hidden className="size-3.5" /> {page.label}
          </button>
        ))}
        <span className="flex-1" />
        {kit.builtIn ? null : (
          <>
            <a className={cn(plain, "flex items-center gap-1.5")} href={`${KIT_DOWNLOADS_PATH.slice(1)}${encodeURIComponent(kit.name)}${KIT_FILE_EXTENSION}`} download aria-label={`Export ${kit.name}`}>
              <DownloadIcon aria-hidden className="size-3.5" /> Export
            </a>
            <button type="button" className={cn(plain, "flex items-center gap-1.5 text-destructive")} onClick={onRemove} aria-label={`Remove ${kit.name}`}>
              <Trash2Icon aria-hidden className="size-3.5" /> Remove
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/** What a kit adds, in a line of chips. */
function ContentsLine({ contents }: { contents: Contents }) {
  const chips: ReactNode[] = [];
  const add = (label: string, names: readonly string[]) => {
    if (names.length > 0) chips.push(<Chip key={label} title={names.join(", ")}>{`${names.length} ${label}${names.length === 1 ? "" : "s"}`}</Chip>);
  };
  add("team", contents.teams);
  add("teammate", contents.workers);
  add("skill", contents.skills);
  add("tool", contents.blocks);
  if (contents.code) chips.push(<Chip key="code" title="kit.ts: hooks, capabilities and flows that run in the server"><CodeIcon aria-hidden className="size-3" /> code</Chip>);
  if (contents.screens) chips.push(<Chip key="screens" title="components.tsx: screens that run in this page"><BlocksIcon aria-hidden className="size-3" /> screens</Chip>);
  return chips.length === 0 ? null : <div className="mt-3 flex flex-wrap gap-1.5">{chips}</div>;
}

function Chip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span title={title} className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs text-text-2">
      {children}
    </span>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={on ? "On: runs after a restart" : "Off: kept, not run"}
      onClick={() => onChange(!on)}
      className={cn("relative h-5 w-9 shrink-0 rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", on ? "border-brand bg-brand" : "border-border-strong bg-accent")}
    >
      <span aria-hidden className={cn("absolute top-1/2 size-3.5 -translate-y-1/2 rounded-full transition-all", on ? "left-[17px] bg-brand-foreground" : "left-0.5 bg-text-3")} />
    </button>
  );
}

/** A kit file, read: what it adds and what it replaces, with Install and Cancel. */
function IncomingKit({ incoming, onInstall, onCancel }: { incoming: { file: string; info?: KitFileInfo; problem?: string; installing?: boolean }; onInstall: () => void; onCancel: () => void }) {
  const { info } = incoming;
  const was = info?.replaces ?? null;
  const verb = was === null ? "Install" : compare(info!.manifest.version, was.version) > 0 ? "Upgrade" : compare(info!.manifest.version, was.version) < 0 ? "Downgrade" : "Reinstall";
  return (
    <ScreenSection title={info === undefined ? `Reading ${incoming.file}…` : `${verb} ${info.manifest.name}?`} className="border-brand/50">
      {incoming.problem === undefined ? null : (
        <p role="alert" className="text-sm whitespace-pre-wrap text-destructive">
          {incoming.problem}
        </p>
      )}
      {info === undefined ? null : (
        <div className="flex flex-col gap-3 text-sm" data-incoming-kit={info.manifest.name}>
          <div>
            <p className="font-semibold text-foreground">
              {info.manifest.name} {was === null ? info.manifest.version : `${was.version} → ${info.manifest.version}`}
              {info.manifest.author === undefined ? null : <span className="font-normal text-text-2"> by {info.manifest.author}</span>}
            </p>
            <p className="text-text-2">{info.manifest.description}</p>
          </div>
          <ContentsLine contents={info.contents} />
          {was === null ? null : <p className="text-text-2">It replaces the {info.manifest.name} in kits/{info.manifest.name}, code included. The one it replaces is kept in .teammates/replaced-kits.</p>}
          {was !== null && was.author !== info.manifest.author ? (
            <p role="alert" className="rounded-sm border border-warning-line bg-warning-soft px-2 py-1.5 text-warning-text">
              The installed {info.manifest.name} says it is by {was.author ?? "no one"}; this file says {info.manifest.author ?? "no one"}. Install it only if you know why.
            </p>
          ) : null}
          {info.contents.code || info.contents.blocks.length > 0 || info.contents.screens ? (
            <p className="rounded-sm border border-warning-line bg-warning-soft px-2 py-1.5 text-warning-text">This kit runs code on this machine, with your permissions. Install kits only from people you trust.</p>
          ) : null}
          <details className="text-xs text-text-3">
            <summary className="cursor-pointer">
              {info.files.length} files · sha256 <span className="font-mono">{info.sha256.slice(0, 16)}…</span>
            </summary>
            <p className="mt-1 font-mono break-all">{info.sha256}</p>
            <ul className="mt-1 max-h-40 overflow-y-auto font-mono">
              {info.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
      <div className="flex justify-end gap-2 text-sm">
        <button type="button" className={plain} onClick={onCancel}>
          Cancel
        </button>
        {info === undefined ? null : (
          <button type="button" className={primary} disabled={incoming.installing === true} onClick={onInstall}>
            {incoming.installing === true ? "Installing…" : verb}
          </button>
        )}
      </div>
    </ScreenSection>
  );
}

/** Compare two versions by their numbers: enough to say upgrade or downgrade. */
function compare(a: string, b: string): number {
  const parts = (v: string) => v.split(/[.+-]/).slice(0, 3).map((p) => Number.parseInt(p, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

function NewKit({ onMade, onCancel }: { onMade: () => void; onCancel: () => void }) {
  const createKit = useAdminAction("createKit");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [fromStarter, setFromStarter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      await createKit({ name: name.trim(), fromStarter, ...(description.trim() === "" ? {} : { description: description.trim() }) });
      onMade();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScreenSection title="New kit" description="A folder in kits/ with a kit.json, a teammate to start from, and a README on what goes where. Open it in your editor to build it out.">
      <form aria-label="New kit" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 text-sm">
        <Field label="Name" hint="Lowercase letters, digits and hyphens, such as daily-standup. It names the folder.">
          <input aria-label="Kit name" autoFocus value={name} onChange={(e) => setName(e.target.value)} className={cn(field, "font-mono text-xs")} placeholder="daily-standup" />
        </Field>
        <Field label="Description" hint="One line on what it adds.">
          <input aria-label="Kit description" value={description} onChange={(e) => setDescription(e.target.value)} className={field} />
        </Field>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={fromStarter} onChange={(e) => setFromStarter(e.target.checked)} className="mt-0.5" />
          <span>
            Start from a copy of the starter team
            <span className="block text-xs text-text-3">Your team becomes this kit's to change, and the built-in starter team is turned off.</span>
          </span>
        </label>
        {problem === undefined ? null : (
          <p role="alert" className="text-sm whitespace-pre-wrap text-destructive">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className={primary} disabled={busy || name.trim() === ""}>
            {busy ? "Making…" : "Make kit"}
          </button>
        </div>
      </form>
    </ScreenSection>
  );
}
