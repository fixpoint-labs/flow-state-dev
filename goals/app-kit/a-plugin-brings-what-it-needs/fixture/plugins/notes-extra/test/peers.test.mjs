// The author's test: run with npm test in the plugin's own folder, against the peer plugins and the
// library its npm install brought.
import assert from "node:assert/strict";
import { test } from "node:test";
import board from "board";
import stamp from "stamp";
import tally, { instance } from "tally";

test("the peer plugins and the library load beside the plugin", () => {
  assert.equal(tally.kitName, "tally");
  assert.equal(board.kitName, "board");
  assert.match(instance, /^[0-9a-f-]{36}$/);
  assert.equal(stamp, "stamped");
});
