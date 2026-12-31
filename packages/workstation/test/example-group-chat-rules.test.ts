/** The rules of a group chat, without a host: whose turn it is, when it stops, and who a line calls. */
import { describe, expect, it } from "vitest";
import { added, ask, answering, begin, calledIn, type Chat, choose, goOn, heard, LONGEST, MOST_PEOPLE, next, Refused, say, setPeople, stop, titleOf, TURNS, USER } from "../../../plugins/group-chat/ui/rules";

const PEOPLE = ["a", "b", "c"];
const opened = () => begin({ id: "chat", title: "", people: PEOPLE, by: USER }, 1);
const asked = (...people: string[]) => choose(say(opened(), { by: USER, text: "Hello" }, 2), people);
let count = 0;
/** Give the word to the next in line, and have them say `text`. */
const turn = (chat: Chat, text = "Yes.") => {
  const given = next(chat, `m${++count}`, 3);
  const now = answering(given);
  return now === undefined ? { chat: given, who: undefined } : { chat: heard(given, now.message, text, 4), who: now.worker };
};

describe("group chat rules", () => {
  it("lets everyone chosen speak in order, then asks who is next only if something was said", () => {
    const one = turn(asked("b", "a"));
    const two = turn(one.chat);
    expect([one.who, two.who]).toEqual(["b", "a"]);
    expect(turn(two.chat).chat.round.state).toBe("choosing");
    // Two who had nothing to add leave nothing to react to.
    const silent = turn(turn(asked("b", "a"), "").chat, " ").chat;
    expect(turn(silent).chat.round.state).toBe("done");
  });

  it("lets only those the user's own line went to work on it, once each", () => {
    const how = (chat: Chat, message: string) => answering(next(chat, message, 3))!.asked;
    const chat = asked("a", "b");
    expect(how(chat, "m")).toBe("chosen");
    // Brought in by what a and b said, whoever they are.
    const after = turn(turn(turn(chat).chat).chat).chat;
    expect(after.round.state).toBe("choosing");
    expect([how(choose(after, ["c"]), "m"), how(choose(after, ["a"]), "m")]).toEqual([undefined, undefined]);
    // The user pressing a name is the user asking.
    const ended = choose(after, []);
    expect(how(ask(ended, "c"), "m")).toBe("pressed");
    // A teammate's line is nobody's work, whoever presses what.
    const theirs = choose(say(opened(), { by: "b", text: "Hello" }, 2), ["a"]);
    expect(how(theirs, "m")).toBeUndefined();
    expect(how(ask(stop(theirs), "c"), "m")).toBeUndefined();
    // Neither stopping nor a new line leaves an old one to work on.
    expect(stop(chat).round.asked).toEqual({});
    expect(say(chat, { by: USER, text: "Else" }, 5).round.asked).toEqual({});
  });

  it("keeps whose turn it is when something is said outside the turns", () => {
    const chat = next(asked("a", "b"), "m", 3);
    const now = added(chat, { by: "c", text: "My task ended." }, 9);
    expect(now).toMatchObject({ turns: chat.turns, round: chat.round, lastAt: 9 });
    expect(now.recent.at(-1)).toEqual({ by: "c", text: "My task ended." });
  });

  it("gives the word to one at a time", () => {
    const given = next(asked("a", "b"), "m", 3);
    expect(next(given, "again", 3)).toBe(given);
  });

  it("never chooses who spoke last, or anyone who isn't in the chat", () => {
    const after = turn(turn(asked("a")).chat).chat;
    expect(after.round.state).toBe("choosing");
    expect(choose(after, ["a", "stranger"]).round).toMatchObject({ state: "done", queue: [] });
  });

  it("holds after its turns are used, however the teammates are chosen, and goes on only when the user says so", () => {
    // Two who would answer each other forever.
    const run = (from: Chat) => {
      let chat = from;
      let turns = 0;
      for (let i = 0; i < 100 && chat.round.state !== "held"; i++) {
        if (chat.round.state === "choosing") chat = choose(chat, [chat.round.last === "a" ? "b" : "a"]);
        const now = turn(chat);
        chat = now.chat;
        turns += now.who === undefined ? 0 : 1;
      }
      return { chat, turns };
    };
    const first = run(asked("a"));
    expect([first.turns, first.chat.round.state]).toEqual([TURNS, "held"]);
    expect(turn(first.chat).who).toBeUndefined();
    const second = run(goOn(first.chat));
    expect([second.turns, second.chat.round.state]).toEqual([TURNS, "held"]);
    expect(goOn(stop(second.chat)).round.state).toBe("done");
  });

  it("hears everyone chosen for the message itself, even past the turn limit", () => {
    const people = Array.from({ length: MOST_PEOPLE }, (_, i) => `p${i}`);
    let chat = choose(say(begin({ id: "chat", title: "", people, by: USER }, 1), { by: USER, text: "All of you?" }, 2), people);
    for (const who of people) {
      const now = turn(chat);
      expect(now.who).toBe(who);
      chat = now.chat;
    }
  });

  it("drops what was still to come when the user writes again, and an answer to the line before changes nothing in the new round", () => {
    const given = next(asked("a", "b"), "late", 3);
    const again = say(given, { by: USER, text: "Never mind, this instead" }, 4);
    expect(again.round).toMatchObject({ n: 2, queue: [], given: 0, state: "choosing" });
    const heardLate = heard(again, "late", "About the first line.", 5);
    expect(heardLate.round).toEqual(again.round);
    expect(heardLate.recent.at(-1)).toEqual({ by: "a", text: "About the first line." });
    expect(heard(heardLate, "late", "Twice.", 6)).toBe(heardLate);
  });

  it("lets the user ask one by hand after it ended, or while others are still to come", () => {
    const done = choose(say(opened(), { by: USER, text: "Thanks" }, 2), []);
    expect(turn(ask(done, "c")).who).toBe("c");
    const waiting = next(asked("a"), "m", 3);
    expect(ask(waiting, "a")).toBe(waiting);
    expect(ask(waiting, "b").round.queue).toEqual(["b"]);
    expect(() => ask(done, "stranger")).toThrow(Refused);
  });

  it("takes one who left out of the line", () => {
    expect(setPeople(asked("a", "b"), ["b", "c"]).round.queue).toEqual(["b"]);
    expect(() => setPeople(opened(), ["a", "a"])).toThrow("A group chat needs at least 2 teammates.");
    expect(() => setPeople(opened(), Array.from({ length: MOST_PEOPLE + 1 }, (_, i) => `p${i}`))).toThrow(Refused);
  });

  it("refuses an empty line and one that is too long, and names itself by the first words", () => {
    expect(() => say(opened(), { by: USER, text: " \n" }, 2)).toThrow("Write something first.");
    expect(() => say(opened(), { by: USER, text: "x".repeat(LONGEST + 1) }, 2)).toThrow(Refused);
    expect(titleOf("  Name the import\nand more")).toBe("Name the import");
    expect(titleOf(`${"word ".repeat(30)}end`)).toMatch(/^(word )*word…$/);
  });

  it("reads who a line calls with @, and nothing else", () => {
    const people = [{ id: "team.writer", name: "Writer" }, { id: "team.two", name: "Writer Two" }, { id: "team.lead", name: "Head of Research" }];
    expect(calledIn("@Writer Two, then @head of research.", people)).toEqual(["team.two", "team.lead"]);
    expect(calledIn("(@team.writer)", people)).toEqual(["team.writer"]);
    expect(calledIn("mail me at jo@writer or @writers, Writer", people)).toEqual([]);
    expect(calledIn("What do you think, @everyone?", people)).toEqual(people.map(({ id }) => id));
  });
});
