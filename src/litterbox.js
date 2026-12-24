const ENDPOINT = "https://litterbox.catbox.moe/resources/internals/api.php";
const ALLOWED_EXPIRY = new Set(["1h", "12h", "24h", "72h"]);

/** Uploads a buffer to Litterbox's temporary public file host. */
export async function uploadTemporary(buffer, filename, mimeType = "application/octet-stream", expiry = "24h") {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error("Cannot upload an empty audio file.");
  const time = ALLOWED_EXPIRY.has(expiry) ? expiry : "24h";
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("time", time);
  form.append("fileToUpload", new Blob([buffer], { type: mimeType }), filename || "audio.mp3");

  const response = await fetch(ENDPOINT, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(90000),
    headers: { "user-agent": "AurenMusicAPI/1.0" }
  });
  const body = (await response.text()).trim();
  if (!response.ok) throw new Error(`Litterbox upload failed (HTTP ${response.status}): ${body.slice(0, 180)}`);
  if (!/^https:\/\/litter\.catbox\.moe\/[A-Za-z0-9._-]+$/.test(body)) {
    throw new Error(`Litterbox returned an unexpected response: ${body.slice(0, 180)}`);
  }
  return { url: body, expiresIn: time };
}
