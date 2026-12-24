import test from "node:test";
import assert from "node:assert/strict";
import { matchesAudioMetadata, durationMatches, mayAcceptAudio } from "../src/audio-validation.js";

test("requires both title and artist in the delivered audio identity",()=>{
  const track={title:"Stay With Me",artist:"Sam Smith"};
  assert.equal(matchesAudioMetadata(track,{title:"Stay With Me",performer:"Sam Smith"}),true);
  assert.equal(matchesAudioMetadata(track,{title:"Stay With Me",performer:"Ruger"}),false);
  assert.equal(matchesAudioMetadata(track,{title:"Unholy",performer:"Sam Smith"}),false);
  assert.equal(matchesAudioMetadata(track,{}),false);
});
test("checks result-list duration against delivered audio duration",()=>{
  assert.equal(durationMatches(173,176),true);
  assert.equal(durationMatches(173,220),false);
  assert.equal(durationMatches(173,null),true);
});
test("ignores unsolicited audio before selection and old audio",()=>{
  assert.equal(mayAcceptAudio({clicked:false,clickedAt:0,messageTime:100}),false);
  assert.equal(mayAcceptAudio({clicked:true,clickedAt:5000,messageTime:2000}),false);
  assert.equal(mayAcceptAudio({clicked:true,clickedAt:5000,messageTime:5000}),true);
  assert.equal(mayAcceptAudio({clicked:true,clickedAt:5000,messageTime:6000}),true);
});
