# Auren Music API v5

A Node.js service for Deezer discovery and Telegram-based retrieval, with temporary public audio delivery through Litterbox.

## What happens on a retrieval

1. A client searches Deezer and selects a track.
2. The API immediately creates a job and returns `jobId`, `statusUrl`, and the service's `downloadUrl`.
3. The Telegram worker sends **only the selected track title + artist** to `@SaveZu_bot`.
4. It inspects the result buttons and chooses the strongest confident title-and-artist match. It does not blindly choose `#1`; if no confident match exists, it fails safely.
5. It downloads the audio and sends a copy to the Telegram account's Saved Messages.
6. It uploads the audio buffer to Litterbox and returns a public temporary URL (24 hours by default). The API's own in-memory download URL remains as a fallback for 15 minutes by default.

Litterbox's temporary hosting supports 1h, 12h, 24h, and 72h expiry choices. The API uses 24h by default. If Litterbox is unavailable, retrieval still completes and the service download URL remains available.

## Concurrency model — important

The HTTP API accepts many independent requests concurrently. Jobs are queued independently and the dashboard can submit and monitor multiple jobs without disabling the whole interface.

**Telegram retrieval itself is deliberately serialized.** All jobs use one authenticated Telegram account and one conversation with the same bot. Sending multiple searches into that same chat at once can mix bot replies, callback buttons, and audio documents between users. Serializing the shared Telegram conversation is the safe way to prevent cross-delivery.

Default queue capacity is 100 total active + waiting jobs (`MAX_QUEUE_SIZE`). To process Telegram retrievals truly in parallel, provision multiple independent Telegram accounts/sessions and a separate bot conversation worker for each. Do not simply create multiple GramJS clients using the same session; that does not isolate the shared bot chat.

## Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Telegram and queue health |
| GET | `/api/v1/search?q=...` | Deezer search |
| GET | `/api/v1/suggest?q=...` | Suggestions |
| GET | `/api/v1/tracks/:id` | Track metadata |
| GET | `/api/v1/preview/:id` | Deezer preview redirect |
| GET | `/api/v1/retrieve/:id` | Create retrieval job by Deezer track ID |
| POST | `/api/v1/retrieve` | Create job by `trackId`, `{track:{title,artist}}`, or `query:'Song - Artist'` |
| GET | `/api/v1/jobs/:id` | Poll job status and get delivery URLs |
| GET | `/api/v1/download/:id` | Service-hosted fallback download |

### Example

```bash
curl -X POST https://YOUR-SERVICE.onrender.com/api/v1/retrieve \
  -H 'Content-Type: application/json' \
  -d '{"trackId":"DEEzer_TRACK_ID"}'
```

Poll the returned `statusUrl` until `status` is `completed`. The completed job returns:

- `publicDownloadUrl`: temporary Litterbox URL, normally valid for 24 hours.
- `downloadUrl`: service fallback URL, valid for `DOWNLOAD_TTL_MS` (15 minutes by default).
- `filename`, `mimeType`, and `sizeBytes`.

The dashboard displays job progress, public links, copy-link controls, and an audio player. Each retrieval has its own job card and polling loop.

## Setup

Requires Node.js 20+.

```bash
npm install
cp .env.example .env
# Set TELEGRAM_API_ID and TELEGRAM_API_HASH, then:
npm run login
# Put the printed session in TELEGRAM_SESSION in .env
npm start
```

Never commit `.env` or share your Telegram session.

## Render environment variables

Set:

- `TELEGRAM_API_ID`
- `TELEGRAM_API_HASH`
- `TELEGRAM_SESSION`
- `TELEGRAM_BOT_USERNAME=SaveZu_bot`
- `MAX_QUEUE_SIZE=100`
- `REQUEST_TIMEOUT_MS=150000`
- `MAX_AUDIO_MB=35`
- `DOWNLOAD_TTL_MS=900000`
- `LITTERBOX_EXPIRY=24h`
- `CORS_ORIGIN=*` (or restrict to your frontend origin)

Keep the service private during testing: there is no API-key or rate-limit layer in this version. Anyone who can reach an unauthenticated public deployment could consume its Telegram retrieval capacity.

## Storage and reliability limits

- Audio is kept in RAM only while the service job is retained; it is not permanently stored by this API.
- Litterbox is an external temporary host; its URL expires independently of Render and the in-memory fallback.
- A Render restart clears jobs and in-memory fallback URLs, but an already-uploaded Litterbox link can remain valid until its own expiry.
- Temporary hosting is a third-party dependency. If it fails, the API reports the upload error and still exposes its internal download fallback.
- The matcher is deterministic scoring logic, not a trained machine-learning model. It checks title and artist evidence and fails closed when the candidate label is ambiguous.
