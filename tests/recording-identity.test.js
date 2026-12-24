import test from "node:test";
import assert from "node:assert/strict";
import { recordingIdentity } from "../src/recording-identity.js";

test("ISRC is the strongest stable recording identity", () => {
  assert.equal(recordingIdentity({title:"Song A",artist:"Artist",isrc:"US-ABC-24-12345"}), recordingIdentity({title:"Different display title",artist:"Other spelling",isrc:"USABC2412345"}));
});

test("normalized title and artist coalesce punctuation and case variants", () => {
  assert.equal(recordingIdentity({title:"Love & War",artist:"A. B."}), recordingIdentity({title:"Love and War",artist:"A B"}));
});

test("different explicit versions do not share an identity", () => {
  assert.notEqual(recordingIdentity({title:"Song",artist:"Artist"}), recordingIdentity({title:"Song (Remix)",artist:"Artist"}));
});
