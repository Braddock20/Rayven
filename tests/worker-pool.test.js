import test from "node:test";
import assert from "node:assert/strict";
import { parseSessions } from "../src/session-config.js";

test("loads unique independent sessions from JSON configuration", () => {
  const sessions = parseSessions({ TELEGRAM_SESSION: "session-a", TELEGRAM_SESSIONS: '["session-b","session-c","session-a"]' });
  assert.deepEqual(sessions, ["session-a", "session-b", "session-c"]);
});

test("supports newline-separated additional sessions", () => {
  const sessions = parseSessions({ TELEGRAM_SESSION: "session-a", TELEGRAM_SESSIONS: "session-b\nsession-c" });
  assert.deepEqual(sessions, ["session-a", "session-b", "session-c"]);
});
