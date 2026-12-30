import "dotenv/config";
import express from "express";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { searchTracks, suggestTracks, getTrack } from "./deezer.js";
import { TelegramWorkerPool } from "./worker-pool.js";
import { uploadTemporary } from "./litterbox.js";
import { recordingIdentity } from "./recording-identity.js";

const app = express();
const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const timeoutMs = Number(process.env.REQUEST_TIMEOUT_MS || 150000);
const maxAudioBytes = Number(process.env.MAX_AUDIO_MB || 35) * 1024 * 1024;
const ttlMs = Number(process.env.DOWNLOAD_TTL_MS || 900000);
const jobs = new Map();
// One active/successful retrieval per normalized recording identity. Failed jobs release the identity for retry.
const recordingJobs = new Map();
const telegram = new TelegramWorkerPool({
  env: process.env,
  timeoutMs,
  maxAudioBytes,
  maxPending: Number(process.env.MAX_QUEUE_SIZE || 100)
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
  const workerStats = telegram.stats;
  const connected = workerStats.workers.filter(w => w.connected).length;
  res.json({
    ok: true,
    service: "auren-music-api",
    telegram: connected ? "connected" : "not-connected",
    connectedWorkers: connected,
    retrievalModel: "identity-deduplicated-load-balanced-provider-lease",
    workers: telegram.stats,
    activeTemporaryDownloads: [...jobs.values()].filter(j => j.buffer).length
  });
});

app.get("/api/v1/search", async (req, res, next) => {
  const q = String(req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "Query parameter q is required." });
  const limit = Math.min(30, Math.max(1, Number(req.query.limit || 15)));
  // bots=1 | forceTelegram=1 | mode=smart → always consult Telegram bots and merge when useful
  const forceBots = ["1","true","yes"].includes(String(req.query.bots || req.query.forceTelegram || "").toLowerCase())
    || String(req.query.mode || "").toLowerCase() === "smart";
  let deezerResults = [];
  let deezerError = null;
  try { deezerResults = await searchTracks(q, limit); }
  catch (error) { deezerError = error.message || "Deezer search failed."; }

  const scoreQuery = (track) => {
    const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    const qn = norm(q);
    const tokens = qn.split(" ").filter((t) => t.length > 1);
    if (!tokens.length) return 0;
    const title = norm(track.title);
    const artist = norm(track.artist);
    const hay = title + " " + artist;
    let hit = 0;
    for (const t of tokens) if (hay.includes(t)) hit++;
    const coverage = hit / tokens.length;
    const phrase = hay.includes(qn) ? 0.35 : 0;
    const titleHit = tokens.filter((t) => title.includes(t)).length / tokens.length;
    const artistHit = tokens.filter((t) => artist.includes(t)).length / tokens.length;
    return Math.min(1, coverage * 0.55 + titleHit * 0.25 + artistHit * 0.2 + phrase);
  };

  const scoredDeezer = deezerResults.map((t) => ({ ...t, matchScore: scoreQuery(t) }));
  scoredDeezer.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));
  const topScore = scoredDeezer[0]?.matchScore || 0;
  const strongCount = scoredDeezer.filter((t) => (t.matchScore || 0) >= 0.55).length;
  const needBots = forceBots || !scoredDeezer.length || topScore < 0.45 || strongCount < 1;

  let botResults = [];
  let searchError = null;
  if (needBots) {
    try {
      const requested = Number(req.query.timeoutMs || 0);
      const timeoutMs = Math.min(
        Number(process.env.BOT_SEARCH_TIMEOUT_MS || 18000),
        requested > 0 ? requested : (forceBots ? 10000 : 9000)
      );
      botResults = await telegram.searchFallback(q, { timeoutMs });
      botResults = botResults.map((t) => ({ ...t, matchScore: scoreQuery(t), source: t.source || "telegram" }));
      botResults.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));
    } catch (error) {
      searchError = error.message || "Telegram provider search failed.";
    }
  }

  // Merge by relevance score (not catalog-first). Reserve room for bot hits
  // so a full Deezer page cannot hide Telegram candidates behind slice(limit).
  const seen = new Set();
  const keyOf = (t) => `${String(t.title || "").toLowerCase()}|${String(t.artist || "").toLowerCase()}`;
  const unique = [];
  for (const t of [...scoredDeezer, ...botResults]) {
    const k = keyOf(t);
    if (!k || k === "|" || seen.has(k)) continue;
    seen.add(k);
    unique.push(t);
  }
  unique.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));

  // When bots ran, keep at least some bot rows in the window even if catalog
  // flooded the top scores with near-duplicates.
  let results;
  if (botResults.length) {
    const botKeys = new Set(botResults.map(keyOf));
    const botsRanked = unique.filter((t) => botKeys.has(keyOf(t)) || t.source === "telegram" || t.provider);
    const catalogRanked = unique.filter((t) => !(botKeys.has(keyOf(t)) || t.source === "telegram" || t.provider));
    const botSlots = Math.min(botsRanked.length, Math.max(5, Math.floor(limit / 2)));
    const catalogSlots = Math.max(0, limit - botSlots);
    results = [...catalogRanked.slice(0, catalogSlots), ...botsRanked.slice(0, botSlots)];
    results.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));
  } else {
    results = unique.slice(0, limit);
  }

  const source = botResults.length && scoredDeezer.length
    ? "mixed"
    : botResults.length
      ? "telegram"
      : "deezer";

  return res.json({
    query: q,
    source,
    results,
    fallbackUsed: botResults.length > 0,
    deezerCount: scoredDeezer.length,
    botCount: botResults.length,
    topScore,
    deezerError,
    searchError,
    providers: telegram.bots,
  });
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
  const identity = recordingIdentity(track);
  const existingId = recordingJobs.get(identity);
  const existing = existingId ? jobs.get(existingId) : null;
  if (existing && existing.status !== "failed" && (!existing.expiresAt || existing.expiresAt > Date.now())) {
    existing.requestCount = (existing.requestCount || 1) + 1;
    return {
      jobId: existing.id, recordingId: existing.recordingId, status: existing.status, title: existing.track.title, artist: existing.track.artist,
      ...jobUrls(req, existing.id), deduplicated: true, requestCount: existing.requestCount,
      provider: existing.provider, providerAttempts: existing.providerAttempts,
      note: "This recording already has an active or successful retrieval. Auren reused its job instead of retrieving it again."
    };
  }
  if (existingId) recordingJobs.delete(identity);

  const id = randomUUID();
  const urls = jobUrls(req, id);
  const job = {
    id, identity, recordingId: identity, requestCount: 1,
    track: { title: track.title, artist: track.artist, id: track.id || null, isrc: track.isrc || null, duration: track.duration || null, version: track.version || null },
    status: "queued", stage: "queued", queuePosition: null,
    providerAttempts: telegram.bots.map(bot=>({bot,status:"available"})),
    createdAt: Date.now(), startedAt: null, completedAt: null,
    buffer: null, filename: null, mimeType: null, workerId: null, provider: null,
    externalUrl: null, externalExpiry: null, externalUploadError: null,
    externalUploadStatus: "not_started", savedMessageStatus: "not_started",
    error: null, expiresAt: null, ...urls
  };
  jobs.set(id, job);
  recordingJobs.set(identity, id);

  telegram.retrieve(job.track, stage => {
    if (job.status === "completed" || job.status === "failed") return;
    job.stage = stage;
    if (stage !== "queued") {
      job.status = "processing";
      if (!job.startedAt) job.startedAt = Date.now();
    }
  }, info => { job.queuePosition = info.position; }, attempt => {
    const current = job.providerAttempts.find(p => p.bot.toLowerCase() === attempt.bot.toLowerCase());
    if (current) Object.assign(current, attempt);
  })
    .then(audio => {
      job.buffer = audio.buffer;
      job.workerId = audio.workerId;
      job.provider = audio.provider || null;
      job.providerAttempts = job.providerAttempts.map(p=>({...p,status:p.bot===job.provider?"won":p.status==="failed"?"failed":"skipped"}));
      job.filename = audio.filename;
      job.mimeType = audio.mimeType;
      job.status = "completed";
      job.stage = "audio_ready";
      job.completedAt = Date.now();
      job.expiresAt = Date.now() + ttlMs;
      job.externalUploadStatus = "uploading";
      job.savedMessageStatus = "sending";
      console.log(`[delivery] Unique recording ${id} ready via @${audio.provider}, worker ${audio.workerId + 1} (${job.buffer.length} bytes).`);

      const background = [
        uploadTemporary(job.buffer, job.filename, job.mimeType, process.env.LITTERBOX_EXPIRY || "24h")
          .then(hosted => {
            job.externalUrl = hosted.url; job.externalExpiry = hosted.expiresIn;
            job.externalUploadStatus = "ready";
            console.log(`[delivery] Temporary public URL ready for ${id}.`);
          })
          .catch(error => {
            job.externalUploadStatus = "failed";
            job.externalUploadError = error.message || "Temporary host upload failed.";
            console.error(`[delivery] Litterbox upload failed for ${id}:`, job.externalUploadError);
          }),
        telegram.copyToSavedMessages(job.workerId, job.buffer, job.filename, `${job.track.title} — ${job.track.artist}\nAuren Music API`)
          .then(() => { job.savedMessageStatus = "sent"; console.log(`[delivery] Saved Messages copy sent for ${id}.`); })
          .catch(error => { job.savedMessageStatus = "failed"; console.error(`[delivery] Saved Messages copy failed for ${id}:`, error?.message || error); })
      ];
      Promise.allSettled(background).catch(() => {});
    })
    .catch(error => {
      job.status = "failed"; job.stage = "failed";
      job.error = error.message || "Retrieval failed.";
      job.providerAttempts = job.providerAttempts.map(p=>({...p,status:p.status==="won"?"won":p.status==="failed"?"failed":"not_attempted"}));
      job.expiresAt = Date.now() + 300000;
      if (recordingJobs.get(identity) === id) recordingJobs.delete(identity);
      console.error(`[job ${id}]`, job.error);
    });

  return {
    jobId: id, recordingId: job.recordingId, status: job.status, title: job.track.title, artist: job.track.artist,
    ...urls, deduplicated: false, workers: telegram.stats, providerAttempts: job.providerAttempts,
    note: "One provider owns each unique recording task. Idle providers take other songs; failed tasks are handed to the next provider. Successful identities are reused while cached."
  };
}

app.get("/api/v1/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found or expired." });
  res.json({
    jobId: job.id,
    recordingId: job.recordingId,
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
    provider: job.provider,
    providerAttempts: job.providerAttempts,
    requestCount: job.requestCount || 1,
    deduplicated: (job.requestCount || 1) > 1,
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
    if (recordingJobs.get(job.identity) === job.id) recordingJobs.delete(job.identity);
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
  for (const [id, job] of jobs) if (job.expiresAt && now > job.expiresAt) {
    jobs.delete(id);
    if (recordingJobs.get(job.identity) === id) recordingJobs.delete(job.identity);
  }
}, 60000).unref();

app.use((error, _req, res, _next) => {
  console.error("[request-error]", error?.stack || error);
  if (!res.headersSent) res.status(error.statusCode || (error.name === "AbortError" ? 504 : 502)).json({ error: error.message || "Request failed." });
});

const server = app.listen(port, () => {
  console.log(`Auren Music API listening on ${port}`);
  telegram.connectAll()
    .then(results => console.log(`Telegram worker startup complete: ${results.filter(r => r.status === "fulfilled").length}/${results.length} connected`))
    .catch(error => console.error("Telegram workers not ready:", error.message));
});

async function shutdown(signal) {
  console.log(`${signal}: shutting down`);
  server.close(async () => { try { await telegram.close(); } finally { process.exit(0); } });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
