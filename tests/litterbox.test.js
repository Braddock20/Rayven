import test from "node:test";
import assert from "node:assert/strict";
import { uploadTemporary } from "../src/litterbox.js";

test("uploads audio to Litterbox and returns its temporary public URL", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return new Response("https://litter.catbox.moe/test-audio.mp3\n", { status: 200 });
  };
  try {
    const result = await uploadTemporary(Buffer.from("audio"), "test-audio.mp3", "audio/mpeg", "12h");
    assert.equal(result.url, "https://litter.catbox.moe/test-audio.mp3");
    assert.equal(result.expiresIn, "12h");
    assert.equal(captured.url, "https://litterbox.catbox.moe/resources/internals/api.php");
    assert.equal(captured.options.method, "POST");
    assert.equal(captured.options.body.get("reqtype"), "fileupload");
    assert.equal(captured.options.body.get("time"), "12h");
  } finally { globalThis.fetch = originalFetch; }
});

test("rejects an unexpected Litterbox response", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("upload error", { status: 200 });
  try { await assert.rejects(uploadTemporary(Buffer.from("x"), "x.mp3"), /unexpected response/); }
  finally { globalThis.fetch = originalFetch; }
});
