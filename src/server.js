import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchTracks, suggestTracks, getTrack } from "./deezer.js";
import { TelegramMusic } from "./telegram.js";
import { SerialQueue } from "./queue.js";

const app = express();
const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const timeoutMs = Number(process.env.REQUEST_TIMEOUT_MS || 120000);
const maxAudioBytes = Number(process.env.MAX_AUDIO_MB || 35) * 1024 * 1024;
const queue = new SerialQueue(Number(process.env.MAX_QUEUE_SIZE || 8));
const telegram = new TelegramMusic({
  apiId: process.env.TELEGRAM_API_ID,
  apiHash: process.env.TELEGRAM_API_HASH,
  session: process.env.TELEGRAM_SESSION,
  botUsername: process.env.TELEGRAM_BOT_USERNAME || "SaveZu_bot",
  timeoutMs,
  maxAudioBytes
});

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
app.use(express.static(path.join(here, "../public")));

app.get("/health", async (_req, res) => {
  let telegramReady = false;
  try {
    if (telegram.client?.connected) telegramReady = await telegram.client.checkAuthorization();
  } catch {}
  res.json({
    ok: true,
    service: "auren-music-api-lite",
    telegram: telegramReady ? "connected" : "not-connected",
    queue: queue.pending
  });
});

app.get("/api/v1/search", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.status(400).json({ error: "Query parameter q is required." });
    res.json({ query: q, results: await searchTracks(q, Number(req.query.limit || 15)) });
  } catch (e) { next(e); }
});

app.get("/api/v1/suggest", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.json({ query: "", results: [] });
    res.json({ query: q, results: await suggestTracks(q, 8) });
  } catch (e) { next(e); }
});

app.get("/api/v1/tracks/:id", async (req, res, next) => {
  try { res.json(await getTrack(req.params.id)); }
  catch (e) { next(e); }
});

app.get("/api/v1/preview/:id", async (req, res, next) => {
  try {
    const track = await getTrack(req.params.id);
    if (!track.preview) return res.status(404).json({ error: "No preview is available for this track." });
    res.redirect(302, track.preview);
  } catch (e) { next(e); }
});

// Selected Deezer track: GET /api/v1/retrieve/:deezerTrackId
app.get("/api/v1/retrieve/:id", async (req, res, next) => {
  try {
    const track = await getTrack(req.params.id);
    await sendRetrievedAudio(track, res);
  } catch (e) { next(e); }
});

// Query fallback is explicit: POST { "query": "artist - song" }.
// Or submit exact Deezer metadata: POST { "track": { "title": "...", "artist": "...", "album": "..." } }
app.post("/api/v1/retrieve", async (req, res, next) => {
  try {
    const body = req.body || {};
    let track = body.track;
    if (body.trackId) track = await getTrack(body.trackId);
    if (!track && body.query) track = { title: String(body.query).trim(), artist: "", album: "" };
    if (!track?.title) return res.status(400).json({ error: "Provide trackId, track metadata, or query." });
    await sendRetrievedAudio(track, res);
  } catch (e) { next(e); }
});

async function sendRetrievedAudio(track, res) {
  const result = await queue.run(() => telegram.retrieve(track));
  if (res.headersSent) return;
  res.set({
    "Content-Type": result.mimeType || "audio/mpeg",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
    "Content-Length": String(result.buffer.length),
    "Cache-Control": "no-store",
    "X-Auren-Matched-Result": encodeURIComponent(result.selectedLabel || "query")
  });
  res.send(result.buffer);
}

app.use((err, _req, res, _next) => {
  console.error("[request-error]", err?.stack || err);
  if (res.headersSent) return;
  const status = err.statusCode || (err.name === "AbortError" ? 504 : 502);
  res.status(status).json({ error: err.message || "Request failed." });
});

const server = app.listen(port, () => {
  console.log(`Auren Music API listening on ${port}`);
  // Connect in the background so the HTTP server can still report health/config errors.
  telegram.connect().then(() => console.log("Telegram session connected"))
    .catch(err => console.error("Telegram connection not ready:", err.message));
});

async function shutdown(signal) {
  console.log(`${signal}: shutting down`);
  server.close(async () => {
    try { await telegram.close(); } finally { process.exit(0); }
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
