/** The scripted SDK of `fake-hooked-cursor-sdk.mjs`, as one that no longer loads `user` settings would be. */
import { Agent as Hooked } from "./fake-hooked-cursor-sdk.mjs";

export const Agent = {
  ...Hooked,
  create: (options) => Hooked.create({ ...options, local: { ...options.local, settingSources: [] } }),
};
