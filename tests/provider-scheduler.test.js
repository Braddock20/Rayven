import test from "node:test";
import assert from "node:assert/strict";
import { rankProvidersByLoad } from "../src/provider-scheduler.js";

test("idle providers receive new unique songs before busy providers", () => {
  const providers = ["all_music_deezer_bot", "SaveZu_bot", "DeezerMusicBot"];
  assert.deepEqual(rankProvidersByLoad(providers, {
    all_music_deezer_bot: 2, SaveZu_bot: 0, DeezerMusicBot: 1
  }), ["SaveZu_bot", "DeezerMusicBot", "all_music_deezer_bot"]);
});

test("configured order breaks equal-load ties", () => {
  assert.deepEqual(rankProvidersByLoad(["first", "second", "third"], {}), ["first", "second", "third"]);
});

test("failed providers are excluded from subsequent handoff", () => {
  assert.deepEqual(rankProvidersByLoad(["first", "second", "third"], {}, new Set(["first"])), ["second", "third"]);
});
