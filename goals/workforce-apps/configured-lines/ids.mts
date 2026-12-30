/** The workers and the lines both the Lab's script and the run read. */
export const CHIEF = "teammates.chief-of-staff";
/** Its name in the Workstation list. */
export const CHIEF_NAME = "Chief of Staff";
export const RESEARCHER = "teammates.researcher";
/** Each line the person sends opens with one of these, and a number. */
export const ASK = { message: "MESSAGE", file: "FILE", look: "LOOK", fail: "FAIL", hold: "HOLD" } as const;
/** What researcher answers. */
export const ANSWER = "The launch is on Nov 12.";
/** The task Chief of Staff files for researcher. */
export const TASK_GOAL = "Fix the typo in the README's first line.";
