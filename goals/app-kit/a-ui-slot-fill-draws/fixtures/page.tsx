/**
 * The app's page, built once by the run: a `FlowProvider` naming the user,
 * and the slot drawn where the app wants its fills. It knows no fill.
 */
import { createRoot } from "react-dom/client";
import { FlowProvider } from "@flow-state-dev/react";
import { UiSlot } from "@flow-state-dev/app/react";

createRoot(document.getElementById("root")!).render(
  <FlowProvider userId="goal-user">
    <main>
      <h1>The app's page</h1>
      <UiSlot kit="goal-app" slot="panels" />
    </main>
  </FlowProvider>,
);
