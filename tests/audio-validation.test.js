import test from "node:test";
import assert from "node:assert/strict";
import { matchesAudioMetadata, durationMatches, mayAcceptAudio, arrivedAfterSelection } from "../src/audio-validation.js";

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


test("rejects an unexpected remix or live version", () => {
  assert.equal(matchesAudioMetadata({title:"Song",artist:"Artist"},{title:"Song Remix",performer:"Artist",filename:"Song Remix.mp3"}),false);
  assert.equal(matchesAudioMetadata({title:"Song (Remix)",artist:"Artist"},{title:"Song",performer:"Artist",filename:"Song.mp3"}),false);
});

test("accepts the requested explicit version", () => {
  assert.equal(matchesAudioMetadata({title:"Song Remix",artist:"Artist"},{title:"Song Remix",performer:"Artist",filename:"Song Remix.mp3"}),true);
});


test("rejects audio already present in the message snapshot before the song click", () => {
  assert.equal(arrivedAfterSelection({messageId:120,maxMessageIdAtClick:121,selectedMessageId:120,editDate:0,clickedAt:100000}),false);
});

test("accepts a new audio message after the song click", () => {
  assert.equal(arrivedAfterSelection({messageId:122,maxMessageIdAtClick:121,selectedMessageId:120,editDate:0,clickedAt:100000}),true);
});
