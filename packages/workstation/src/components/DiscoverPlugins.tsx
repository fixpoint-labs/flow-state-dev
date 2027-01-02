/**
 * *Discover*: a card for each plugin in the `plugins/` folder of the checkout Workstation runs from,
 * read when the tab opens. *Install* reads that plugin into the screen's batch, so several wait
 * for one approval and one restart. One that can't be installed here says why.
 */
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { useDiscoveredPlugins } from "@flow-state-dev/app/react";
import { Loading } from "../../plugin-ui/parts";
import { groupsOf } from "../lib/plugin-groups";
import { titleOf } from "../lib/roster";
import { cn } from "../lib/utils";
import { PluginTile, Tag } from "./PluginTile";
import { plain } from "./TeammateForms";

export interface DiscoverPluginsProps {
  /** Whether that plugin's install waits in the batch. */
  readonly waiting: (name: string) => boolean;
  readonly canInstall: boolean;
  readonly busy: boolean;
  readonly onInstall: (name: string) => void;
  /** Its install leaves the batch. */
  readonly onDrop: (name: string) => void;
}

export function DiscoverPlugins({ waiting, canInstall, busy, onInstall, onDrop }: DiscoverPluginsProps) {
  const { plugins, failure } = useDiscoveredPlugins();
  const [query, setQuery] = useState("");
  if (plugins === undefined) return <div className="mx-auto w-full max-w-4xl px-6 pt-4 text-sm text-text-3">{failure === undefined ? <Loading label="Loading the plugins" /> : `The plugins didn't load: ${failure}`}</div>;
  const words = query.trim().toLowerCase();
  const groups = groupsOf(plugins.filter(({ name, description = "" }) => [name, titleOf(name), description].some((text) => text.toLowerCase().includes(words))));
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-3 px-6 pt-3">
      <label className="relative flex w-64 items-center self-end">
        <SearchIcon aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-text-3" />
        <input type="search" aria-label="Search plugins to install" placeholder="Search plugins" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-md border border-border-strong bg-card py-1.5 pr-2 pl-8 text-sm" />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto pb-12">
        {groups.length === 0 ? <p className="text-sm text-text-3">{plugins.length === 0 ? "No plugins in the folder." : "None match."}</p> : null}
        {groups.map(({ category, title, rows }) => (
          <section key={category} aria-label={title} className="mb-5">
            <h2 className="mb-2 text-xs font-medium tracking-wide text-text-2 uppercase">{title}</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {rows.map(({ name, version, description, icon, installed, problem }) => (
                <li key={name} data-discover={name} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
                  <div className="flex items-start gap-3">
                    <PluginTile icon={icon} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{titleOf(name)}</p>
                      <p className="truncate font-mono text-xs text-text-3">{[name, version].filter(Boolean).join(" · ")}</p>
                    </div>
                    {installed ? (
                      <Tag>Installed</Tag>
                    ) : problem !== undefined ? null : (
                      <button type="button" aria-label={waiting(name) ? `Don't install ${titleOf(name)}` : `Install ${titleOf(name)}`} className={cn(plain, "shrink-0 bg-card text-xs")} disabled={busy || (!waiting(name) && !canInstall)} onClick={() => (waiting(name) ? onDrop(name) : onInstall(name))}>
                        {waiting(name) ? "Don't install" : "Install"}
                      </button>
                    )}
                  </div>
                  {description === undefined ? null : <p className="text-sm text-text-2">{description}</p>}
                  {installed || problem === undefined ? null : <p className="text-xs break-words text-text-3">Can't be installed here: {problem}</p>}
                  {waiting(name) ? <p className="text-xs text-text-2">Waits for your approval above.</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
