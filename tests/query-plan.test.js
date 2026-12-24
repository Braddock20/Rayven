import test from "node:test";
import assert from "node:assert/strict";
import { buildQueryVariants } from "../src/query-plan.js";

test("query plan starts with exact title and artist, then expands safely", () => {
  const plan = buildQueryVariants({ title: "Come & Go", artist: "Juice WRLD" });
  assert.equal(plan[0].query, "Come & Go Juice WRLD");
  assert.ok(plan.some(item => item.reason === "quoted-title"));
  assert.ok(plan.some(item => item.reason === "artist-first"));
});

test("query plan removes duplicate variants and can simplify featured title", () => {
  const plan = buildQueryVariants({ title: "Song (feat. Guest)", artist: "Main Artist" });
  assert.equal(new Set(plan.map(item => item.query.toLowerCase())).size, plan.length);
  assert.ok(plan.some(item => item.reason === "title-without-featured-artist"));
});

test("missing identity fields produce no search tasks", () => {
  assert.deepEqual(buildQueryVariants({ title: "Only title" }), []);
});
