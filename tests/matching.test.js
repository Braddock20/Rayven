import test from "node:test";
import assert from "node:assert/strict";
import { bestButton, flattenButtons } from "../src/matching.js";

test("selects the matching title and artist instead of an earlier wrong-artist result", () => {
  const rows = [{ buttons: [
    { text: "#1 Wishing Well - Random Artist", data: Buffer.from("wrong") },
    { text: "#2 Wishing Well - Juice WRLD", data: Buffer.from("right") },
    { text: "#3 Juice WRLD interview about Wishing Well", data: Buffer.from("bad") }
  ] }];
  const match = bestButton({ title: "Wishing Well", artist: "Juice WRLD" }, rows);
  assert.equal(match?.label, "#2 Wishing Well - Juice WRLD");
});

test("fails closed when no candidate contains both title and artist", () => {
  const rows = [{ buttons: [{ text: "Wishing Well - Random Artist", data: Buffer.from("wrong") }] }];
  assert.equal(bestButton({ title: "Wishing Well", artist: "Juice WRLD" }, rows), null);
});

test("flattens GramJS keyboard row objects", () => {
  assert.equal(flattenButtons([{ buttons: [{ text: "one" }, { text: "two" }] }]).length, 2);
});
