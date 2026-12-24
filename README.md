# Auren Music API v7 — Smart Matching + Telegram Worker Pool

A Node.js API using Deezer for discovery and `@SaveZu_bot` for audio retrieval. It preserves the instant in-memory download and optional Litterbox mirror.

## v7 improvements

- **Edited-message detection:** before each search, the worker snapshots recent bot-chat messages. It now detects both newly-created messages and older messages edited in place. This fixes a class of follow-up searches that were invisible to the old `message.id > firstId` rule.
- **Smarter result ranking:** compares title and artist independently, tolerates artist/title order changes, punctuation, accents, and extra YouTube metadata, penalizes version mismatches, and rejects obvious commentary/reaction content. A candidate must still show credible evidence for both title and artist.
- **Worker pool:** each independent Telegram account gets its own GramJS client, bot conversation, and serial queue. Jobs are assigned to the least-loaded worker. Separate workers can retrieve in parallel without sharing callback state.
- **Faster media transfer:** audio download requests use multiple workers/chunks where GramJS supports them.
- **Independent delivery:** the API download becomes available immediately after the audio buffer arrives. Saved Messages and Litterbox uploads continue in the background.

The matcher is deterministic heuristic scoring, not a trained AI model. No system can guarantee a correct selection if the bot's buttons omit the artist/title evidence or present ambiguous results; in that case Auren refuses to guess rather than risk delivering the wrong track.

## Critical concurrency requirement

**Parallel Telegram retrieval requires different Telegram accounts, not merely multiple sessions for the same account.** Multiple sessions logged into one account share the same SaveZu conversation and do not isolate its messages/callbacks. A single account therefore has one safe active retrieval lane. The API can accept many concurrent HTTP requests, but those jobs share that one lane.

To add independent lanes:

1. Create/login separate Telegram accounts that are permitted to use the source bot.
2. Generate a GramJS session string for each account with `npm run login` (run with that account's API credentials/login).
3. Keep the first session in `TELEGRAM_SESSION`.
4. Add the additional session strings to `TELEGRAM_SESSIONS` as a JSON array, e.g. `["SESSION_TWO","SESSION_THREE"]`.
5. Each additional session must belong to a different Telegram account. Do not duplicate the same account session.

The pool automatically distributes requests to the worker with the shortest queue. With 1 account there is 1 retrieval lane; with 3 independent accounts there can be up to 3 active Telegram retrievals. Telegram/source-bot rate limits and Render CPU/network capacity still apply; 50 simultaneous retrievals cannot be promised by merely setting a queue value to 50.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Worker connectivity and load |
| GET | `/api/v1/search?q=...` | Deezer search |
| GET | `/api/v1/suggest?q=...` | Suggestions |
| GET | `/api/v1/tracks/:id` | Track metadata |
| GET | `/api/v1/preview/:id` | Preview redirect |
| GET | `/api/v1/retrieve/:id` | Create job by Deezer track ID |
| POST | `/api/v1/retrieve` | Create job by trackId, structured track, or explicit query |
| GET | `/api/v1/jobs/:id` | Job status and delivery URLs |
| GET | `/api/v1/download/:id` | Immediate service-hosted fallback download |

Example:

```bash
curl -X POST https://YOUR-SERVICE.onrender.com/api/v1/retrieve \
  -H 'Content-Type: application/json' \
  -d '{"track":{"title":"Wishing Well","artist":"Juice WRLD"}}'
```

Poll `statusUrl`. Once completed, use `downloadUrl`; `publicDownloadUrl` appears when Litterbox upload finishes.

## Render environment

Required:

- `TELEGRAM_API_ID`
- `TELEGRAM_API_HASH`
- `TELEGRAM_SESSION` (first worker account)

Optional:

- `TELEGRAM_SESSIONS` — JSON array of extra sessions, each from a different Telegram account
- `TELEGRAM_BOT_USERNAME=SaveZu_bot`
- `MAX_QUEUE_SIZE=100` (per-worker waiting + active capacity)
- `REQUEST_TIMEOUT_MS=150000`
- `MAX_AUDIO_MB=35`
- `DOWNLOAD_TTL_MS=900000`
- `LITTERBOX_EXPIRY=24h`
- `CORS_ORIGIN=*`

Never expose or commit session strings. Keep this unauthenticated API private during testing.

## Limits

Audio buffers and jobs live in RAM; Render restarts clear them. Litterbox URLs expire independently. The API does not permanently store audio. For sustained 50+ concurrent retrievals, provision enough independent Telegram accounts and adequate Render resources, then load-test gradually and respect source-bot rate limits.
