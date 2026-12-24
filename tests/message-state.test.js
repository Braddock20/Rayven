import test from "node:test";
import assert from "node:assert/strict";
import { messageFingerprint, isNewOrEditedMessage } from "../src/message-state.js";

test("detects an older bot message edited in place", () => {
  const before = { id: 50, message: "Searching...", replyMarkup: null };
  const baseline = new Map([[50, messageFingerprint(before)]]);
  const after = { id: 50, message: "4 results", replyMarkup: { rows: [{ buttons: [{ text: "#1 Artist - Song", data: Buffer.from("cb") }] }] } };
  assert.equal(isNewOrEditedMessage(after, baseline, 50), true);
});

test("ignores unchanged old bot messages", () => {
  const before = { id: 50, message: "Old results", replyMarkup: null };
  const baseline = new Map([[50, messageFingerprint(before)]]);
  assert.equal(isNewOrEditedMessage(before, baseline, 50), false);
});

test("detects newly created bot messages", () => {
  assert.equal(isNewOrEditedMessage({ id: 51, message: "New result" }, new Map(), 50), true);
});
