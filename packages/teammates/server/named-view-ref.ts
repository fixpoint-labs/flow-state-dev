/** The view a plugin names in a fill's fields, as `<flow>/<view>` (`server/slots.ts`): the reference the page reads it by. */
import { viewRef } from "@flow-state-dev/client";

export function namedViewRef(name: string) {
  const [flow, view] = name.split("/") as [string, string];
  return viewRef(flow, view);
}
