/** The contracts, and the reads and the call both of the plugin's screens use. */
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";

export const CONTRACTS = [
  { id: "acme", name: "Acme Ltd", renews: "1 March", notice: "60 days", value: "£24,000", clause: "Either party may end this agreement with sixty days' written notice before the renewal date." },
  { id: "globex", name: "Globex", renews: "14 June", notice: "30 days", value: "£8,400", clause: "This agreement renews for a further year unless ended with thirty days' notice." },
  { id: "initech", name: "Initech", renews: "Not in this document", notice: "90 days", value: "£51,000", clause: "Ninety days' notice is required to end the services." },
];

export const useApproved = () => (useView(viewRef("contracts", "list"), {} as never, { pollIntervalMs: 1_000 }).value ?? []) as string[];
