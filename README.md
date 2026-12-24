# Auren Music API v8 — Multi-Bot Retrieval Engine

A Node.js API using Deezer for discovery and a priority-ordered pool of Telegram music bots. Default order: `@all_music_deezer_bot` first, `@SaveZu_bot` as fallback. It preserves the instant in-memory download and optional Litterbox mirror.

## v8 improvements

- **Multi-bot providers:** `@all_music_deezer_bot` is the primary retriever; `@SaveZu_bot` is the first fallback. Add more bot usernames in `TELEGRAM_BOTS` in priority order. A provider is attempted until one successfully returns a validated audio file.
- **Ignore unsolicited audio:** audio sent alongside the search-result list is ignored until Auren clicks a confidently matched result button.
- **Audio validation:** where Telegram exposes audio metadata, Auren checks title, performer and duration against the requested track and the duration shown in the bot result list. Clear mismatches are rejected. Missing metadata is not treated as proof of a mismatch; the selected callback remains the gate.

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
5. Each additional session must belong to a different Telegram account. Do not duplicate the same account session. A single account can use multiple configured bot conversations, but each individual bot conversation remains serialized to avoid mixing its messages and callbacks.

The pool automatically distributes requests to the worker with the shortest queue. With one account, each bot has one safe retrieval lane; multiple configured bot conversations can run independently. More Telegram accounts add parallel lanes per bot. Telegram/source-bot rate limits and Render CPU/network capacity still apply; 50 simultaneous retrievals cannot be promised by merely setting a queue value to 50.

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
- `TELEGRAM_BOT_USERNAME=all_music_deezer_bot` (legacy single-primary setting)
- `TELEGRAM_BOTS` — JSON array or comma/newline-separated bot usernames, in priority order. Example: `["all_music_deezer_bot","SaveZu_bot","another_music_bot"]`
- `MAX_QUEUE_SIZE=100` (per-worker waiting + active capacity)
- `REQUEST_TIMEOUT_MS=150000`
- `MAX_AUDIO_MB=35`
- `DOWNLOAD_TTL_MS=900000`
- `LITTERBOX_EXPIRY=24h`
- `CORS_ORIGIN=*`

Never expose or commit session strings. Keep this unauthenticated API private during testing.

## Limits

Audio buffers and jobs live in RAM; Render restarts clear them. Litterbox URLs expire independently. The API does not permanently store audio. For sustained 50+ concurrent retrievals, provision enough independent Telegram accounts and adequate Render resources, then load-test gradually and respect source-bot rate limits.


## Adding more retrieval bots

Set `TELEGRAM_BOTS` to a JSON array in priority order, for example:

```json
["all_music_deezer_bot", "SaveZu_bot", "another_music_bot"]
```

Auren tries them in order and moves to the next provider when a bot errors, times out, has no confident title+artist result, or fails audio validation. Config-only onboarding works for bots that accept a plain text `title artist` search, return inline result buttons, and deliver a Telegram audio document with title/artist identity metadata (or a filename containing both). A bot with a different interaction pattern needs its own adapter; simply adding its username cannot make an incompatible bot flow work.
