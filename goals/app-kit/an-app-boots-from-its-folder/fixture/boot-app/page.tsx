/**
 * The app's page, built by the goal's run into `dist/`: the app's panels,
 * where plugins' fills draw, and its Settings screen, one page per plugin the
 * admin flow lists. It knows no fill and no plugin.
 */
import { createRoot } from "react-dom/client";
import { FlowProvider } from "@flow-state-dev/react";
import { PluginSettingsPage, UiSlot, useAppSettings, withStartSecret } from "@flow-state-dev/app/react";

function Settings() {
  const { plugins, failure, refresh } = useAppSettings();
  if (failure !== undefined) return <p role="alert">Settings didn't load: {failure}</p>;
  if (plugins === undefined) return <p>Loading…</p>;
  return (
    <>
      {plugins.map((p) => (
        <PluginSettingsPage key={`${p.scope}:${p.name}`} listed={p} onSaved={refresh} />
      ))}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <FlowProvider userId="goal-operator" fetcher={withStartSecret()}>
    <main>
      <h1>Boot</h1>
      <UiSlot kit="boot-app" slot="panels" />
      <Settings />
    </main>
  </FlowProvider>,
);
