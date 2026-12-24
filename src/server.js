import "dotenv/config";
import express from "express";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { searchTracks, suggestTracks, getTrack } from "./deezer.js";
import { TelegramMusic } from "./telegram.js";
import { SerialQueue } from "./queue.js";
import { uploadTemporary } from "./litterbox.js";

const app = express();
const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const timeoutMs = Number(process.env.REQUEST_TIMEOUT_MS || 150000);
const maxAudioBytes = Number(process.env.MAX_AUDIO_MB || 35) * 1024 * 1024;
const ttlMs = Number(process.env.DOWNLOAD_TTL_MS || 900000);
const queue = new SerialQueue(Number(process.env.MAX_QUEUE_SIZE || 100));
const jobs = new Map();
const telegram = new TelegramMusic({
  apiId: process.env.TELEGRAM_API_ID,
  apiHash: process.env.TELEGRAM_API_HASH,
  session: process.env.TELEGRAM_SESSION,
  botUsername: process.env.TELEGRAM_BOT_USERNAME || "SaveZu_bot",
  timeoutMs,
  maxAudioBytes
});

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.CORS_ORIGIN || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition,Content-Type,Content-Length");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "64kb" }));
app.use(express.static(path.join(here, "../public")));

const baseUrl = req => `${req.protocol}://${req.get("host")}`;
const jobUrls = (req, id) => ({
  statusUrl: `${baseUrl(req)}/api/v1/jobs/${id}`,
  downloadUrl: `${baseUrl(req)}/api/v1/download/${id}`
});

app.get("/health", async (_req, res) => {
  let connected = false;
  try { connected = !!telegram.client?.connected && await telegram.client.checkAuthorization(); } catch {}
  res.json({
    ok: true,
    service: "auren-music-api",
    telegram: connected ? "connected" : "not-connected",
    retrievalModel: "single-chat-safe-queue-fast-delivery",
    queue: queue.stats,
    activeTemporaryDownloads: [...jobs.values()].filter(j => j.buffer).length
  });
});

app.get("/api/v1/search", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.status(400).json({ error: "Query parameter q is required." });
    res.json({ query: q, results: await searchTracks(q, Number(req.query.limit || 15)) });
  } catch (error) { next(error); }
});
app.get("/api/v1/suggest", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.json({ query: "", results: [] });
    res.json({ query: q, results: await suggestTracks(q, 8) });
  } catch (error) { next(error); }
});
app.get("/api/v1/tracks/:id", async (req, res, next) => {
  try { res.json(await getTrack(req.params.id)); } catch (error) { next(error); }
});
app.get("/api/v1/preview/:id", async (req, res, next) => {
  try {
    const track = await getTrack(req.params.id);
    if (!track.preview) return res.status(404).json({ error: "No preview available." });
    res.redirect(302, track.preview);
  } catch (error) { next(error); }
});

app.get("/api/v1/retrieve/:id", async (req, res, next) => {
  try { res.status(202).json(startJob(await getTrack(req.params.id), req)); }
  catch (error) { next(error); }
});
app.post("/api/v1/retrieve", async (req, res, next) => {
  try {
    const body = req.body || {};
    let track;
    if (body.trackId) track = await getTrack(body.trackId);
    else if (body.track?.title && body.track?.artist) {
      track = { title: String(body.track.title).trim(), artist: String(body.track.artist).trim() };
    } else if (body.query) {
      const parts = String(body.query).trim().split(/\s+-\s+/);
      if (parts.length < 2) return res.status(400).json({ error: "Use query:'Song title - Artist', or track:{title,artist}." });
      track = { title: parts[0], artist: parts.slice(1).join(" - ") };
    } else return res.status(400).json({ error: "Provide trackId, track:{title,artist}, or query:'Song - Artist'." });
    res.status(202).json(startJob(track, req));
  } catch (error) { next(error); }
});

function startJob(track, req) {
  const id = randomUUID();
  const urls = jobUrls(req, id);
  const job = {
    id,
    track: { title: track.title, artist: track.artist },
    status: "queued",
    stage: "queued",
    queuePosition: null,
    createdAt: Date.now(),
    startedAt: null,
    completedAt: null,
    buffer: null,
    filename: null,
    mimeType: null,
    externalUrl: null,
    externalExpiry: null,
    externalUploadError: null,
    externalUploadStatus: "not_started",
    savedMessageStatus: "not_started",
    error: null,
    expiresAt: null,
    ...urls
  };
  jobs.set(id, job);

  queue.run(async () => {
    job.status = "processing";
    job.stage = "searching";
    job.startedAt = Date.now();
    job.queuePosition = 0;
    try {
      const audio = await telegram.retrieve(job.track, stage => { job.stage = stage; });
      job.buffer = audio.buffer;
      job.filename = audio.filename;
      job.mimeType = audio.mimeType;

      // Fast path: make the service URL usable immediately. Do not wait for
      // Saved Messages or a third-party host before releasing the audio.
      job.status = "completed";
      job.stage = "audio_ready";
      job.completedAt = Date.now();
      job.expiresAt = Date.now() + ttlMs;
      job.externalUploadStatus = "uploading";
      job.savedMessageStatus = "sending";
      console.log(`[delivery] Job ${id} is downloadable now (${job.buffer.length} bytes).`);

      // Side effects run in parallel and never hold up the requester.
      const background = [
        uploadTemporary(job.buffer, job.filename, job.mimeType, process.env.LITTERBOX_EXPIRY || "24h")
          .then(hosted => {
            job.externalUrl = hosted.url;
            job.externalExpiry = hosted.expiresIn;
            job.externalUploadStatus = "ready";
            console.log(`[delivery] Temporary public URL ready for ${id}.`);
          })
          .catch(error => {
            job.externalUploadStatus = "failed";
            job.externalUploadError = error.message || "Temporary host upload failed.";
            console.error(`[delivery] Litterbox upload failed for job ${id}:`, job.externalUploadError);
          }),
        telegram.copyToSavedMessages(job.buffer, job.filename, `${job.track.title} — ${job.track.artist}\nAuren Music API`)
          .then(() => { job.savedMessageStatus = "sent"; console.log(`[delivery] Saved Messages copy sent for ${id}.`); })
          .catch(error => { job.savedMessageStatus = "failed"; console.error(`[delivery] Saved Messages copy failed for ${id}:`, error?.message || error); })
      ];
      Promise.allSettled(background).catch(() => {});
    } catch (error) {
      job.status = "failed";
      job.stage = "failed";
      job.error = error.message || "Retrieval failed.";
      job.expiresAt = Date.now() + 300000;
    }
  }, info => { job.queuePosition = info.position; })
    .catch(error => {
      job.status = "failed";
      job.stage = "failed";
      job.error = error.message || "Queue failed.";
      job.expiresAt = Date.now() + 300000;
    });

  return {
    jobId: id,
    status: job.status,
    title: job.track.title,
    artist: job.track.artist,
    ...urls,
    queue: queue.stats,
    note: "Requests are accepted concurrently. This single Telegram bot chat processes retrieval transactions one at a time to prevent cross-matching results."
  };
}

app.get("/api/v1/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found or expired." });
  res.json({
    jobId: job.id,
    title: job.track.title,
    artist: job.track.artist,
    status: job.status,
    stage: job.stage,
    queuePosition: job.status === "queued" ? job.queuePosition : 0,
    error: job.error,
    downloadUrl: job.downloadUrl,
    publicDownloadUrl: job.externalUrl,
    publicLinkExpiresIn: job.externalExpiry,
    publicUploadError: job.externalUploadError,
    publicUploadStatus: job.externalUploadStatus,
    savedMessageStatus: job.savedMessageStatus,
    filename: job.filename,
    mimeType: job.mimeType,
    sizeBytes: job.buffer?.length || null,
    createdAt: new Date(job.createdAt).toISOString(),
    completedAt: job.completedAt ? new Date(job.completedAt).toISOString() : null,
    expiresAt: job.expiresAt ? new Date(job.expiresAt).toISOString() : null
  });
});

app.get("/api/v1/download/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Download not found or expired." });
  if (!job.buffer) {
    return res.status(409).json({ error: "Audio is not ready yet.", status: job.status, stage: job.stage });
  }
  if (job.expiresAt && Date.now() > job.expiresAt) {
    jobs.delete(job.id);
    return res.status(410).json({ error: "Temporary service link expired. Use the public Litterbox URL if it is still within its expiry period, or request the song again." });
  }
  res.set({
    "Content-Type": job.mimeType || "audio/mpeg",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(job.filename || "audio.mp3")}`,
    "Content-Length": String(job.buffer.length),
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "Access-Control-Allow-Origin": process.env.CORS_ORIGIN || "*"
  });
  res.status(200).end(job.buffer);
});

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.expiresAt && now > job.expiresAt) jobs.delete(id);
}, 60000).unref();

app.use((error, _req, res, _next) => {
  console.error("[request-error]", error?.stack || error);
  if (!res.headersSent) res.status(error.statusCode || (error.name === "AbortError" ? 504 : 502)).json({ error: error.message || "Request failed." });
});

const server = app.listen(port, () => {
  console.log(`Auren Music API listening on ${port}`);
  telegram.connect()
    .then(() => console.log("Telegram session connected"))
    .catch(error => console.error("Telegram not ready:", error.message));
});

async function shutdown(signal) {
  console.log(`${signal}: shutting down`);
  server.close(async () => { try { await telegram.close(); } finally { process.exit(0); } });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
