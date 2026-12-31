/** What the first screen shows before there is a chat: a short one, made up, so the idea needs no explaining. Never stored. */
import type { Person } from "./api";
import type { Entry } from "./lines";

const one = (key: string, name: string, color: string): Person => ({ id: `sample.${key}`, name, about: "", color, flow: "", offered: false });
const PEOPLE = [one("writer", "Writer", "rose"), one("researcher", "Researcher", "iris"), one("release", "Release Lead", "amber")];
export const sampleOf = (id: string): Person => PEOPLE.find((person) => person.id === id)!;
export const SAMPLE: readonly Entry[] = [
  { id: "s1", kind: "user", text: "Can we announce the new import on Thursday?" },
  { id: "s2", kind: "picked", value: { people: [{ id: "sample.release", why: "runs releases" }, { id: "sample.writer", why: "writes the post" }] } },
  { id: "s3", kind: "reply", value: { by: "sample.release", message: "s3", text: "It ships Wednesday night if the last fix lands. Researcher, did the big files pass?" } },
  { id: "s4", kind: "picked", value: { people: [{ id: "sample.researcher", why: "tested the files" }] } },
  { id: "s5", kind: "reply", value: { by: "sample.researcher", message: "s5", text: "All but the 2 GB one, which stops at 80%. Under 1 GB is fine." } },
  { id: "s6", kind: "reply", value: { by: "sample.writer", message: "s6", text: "Then I'll say **files up to 1 GB**, and we can still go Thursday." } },
];
