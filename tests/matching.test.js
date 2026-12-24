import test from "node:test";
import assert from "node:assert/strict";
import { bestButton, flattenButtons, scoreCandidate, parseBotTrackLabel } from "../src/matching.js";

const btn = text => ({ text, data: Buffer.from(text) });

test("selects the correct artist even when it is not result #1", () => {
  const rows = [{ buttons: [
    btn("#1 Wishing Well - Random Artist"),
    btn("#2 Wishing Well - Juice WRLD"),
    btn("#3 Juice WRLD interview about Wishing Well")
  ] }];
  assert.equal(bestButton({ title: "Wishing Well", artist: "Juice WRLD" }, rows)?.label, "#2 Wishing Well - Juice WRLD");
});

test("tolerates YouTube suffixes, punctuation and artist-title order", () => {
  const rows = [{ buttons: [
    btn("#1 Walk Off The Earth - My Stupid Heart (Official Music Video)"),
    btn("#2 Another Earth - My Stupid Heart cover")
  ] }];
  assert.equal(bestButton({ title: "My Stupid Heart", artist: "Walk Off The Earth" }, rows)?.label,
    "#1 Walk Off The Earth - My Stupid Heart (Official Music Video)");
});

test("does not let a title-only or artist-only result pass", () => {
  assert.equal(scoreCandidate({title:"Wishing Well",artist:"Juice WRLD"},"Wishing Well Official Audio").eligible,false);
  assert.equal(scoreCandidate({title:"Wishing Well",artist:"Juice WRLD"},"Juice WRLD Official Audio").eligible,false);
});

test("rejects unrelated commentary even if both words appear", () => {
  assert.equal(scoreCandidate({title:"Wishing Well",artist:"Juice WRLD"},"Juice WRLD interview about Wishing Well").eligible,false);
});

test("fails closed if no candidate matches both fields", () => {
  const rows = [{ buttons: [btn("Wishing Well - Random Artist")] }];
  assert.equal(bestButton({ title: "Wishing Well", artist: "Juice WRLD" }, rows), null);
});

test("flattens GramJS keyboard row objects", () => {
  assert.equal(flattenButtons([{ buttons: [btn("one"), btn("two")] }]).length, 2);
});


test("parses title-first All Musica results and strips duration",()=>{
  assert.deepEqual(parseBotTrackLabel("• 2:53 • Stay With Me — Sam Smith","all_music_deezer_bot"),{label:"Stay With Me — Sam Smith",title:"Stay With Me",artist:"Sam Smith"});
});
test("parses artist-first numbered DeezerMusic results",()=>{
  assert.deepEqual(parseBotTrackLabel("3. Pheelz - Finesse (feat. BNXN)","DeezerMusicBot"),{label:"Pheelz - Finesse (feat. BNXN)",title:"Finesse (feat. BNXN)",artist:"Pheelz"});
});
