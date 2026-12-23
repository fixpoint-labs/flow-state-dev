import { useMemo } from "react";
import { createClient } from "@flow-state-dev/client";
import { useFlowContext } from "@flow-state-dev/react";
/** The page's own connection, read from public context: user, base path and fetcher. */
export function usePageClient() {
  const { userId, baseUrl, apiPath, fetcher } = useFlowContext();
  return useMemo(() => createClient({ userId: userId!, baseUrl: baseUrl ?? "", apiPath, fetcher }), [userId, baseUrl, apiPath, fetcher]);
}
