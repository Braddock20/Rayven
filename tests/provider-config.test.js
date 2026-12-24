import test from "node:test";
import assert from "node:assert/strict";
import { parseBots } from "../src/provider-config.js";

test("defaults to All Música, SaveZu and DeezerMusic in configured order",()=>{
  assert.deepEqual(parseBots({}),["all_music_deezer_bot","SaveZu_bot","DeezerMusicBot"]);
});
test("uses configured priority, strips @ and removes duplicates",()=>{
  assert.deepEqual(parseBots({TELEGRAM_BOTS:'["@all_music_deezer_bot","@other_bot","other_bot"]'}),["all_music_deezer_bot","other_bot"]);
});
test("supports newline or comma separated provider list",()=>{
  assert.deepEqual(parseBots({TELEGRAM_BOTS:"@one_bot,\n@two_bot"}),["one_bot","two_bot"]);
});
