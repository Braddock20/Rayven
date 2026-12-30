# Rayven (Auren) — Full-audio retrieval engine

**Role:** Pull **full audio** tracks via Telegram music bots.  
**Not required for previews:** the public edge API is [Pulse](https://github.com/Braddock20/pulse-music-api) (Cloudflare Worker). Pulse can optionally call this service when a client wants a full file.

## How Pulse and Rayven connect (loose)

| Service | Runs on | Responsibility | Failure impact |
|---------|---------|----------------|----------------|
| **Pulse** | Cloudflare Workers | Search, 30s previews, `/full` job starter | Independent — works without Rayven |
| **Rayven** | Node (Render) | Full-track Telegram retrieval only | Independent — works without Pulse |

Pulse sets `RAYVEN_BASE_URL` → `POST /api/v1/retrieve`. Job state stays on Rayven. Client polls Rayven `statusUrl` / `downloadUrl`.

## Sessions: manual env only (no Neon / DB)

Telegram sessions are **strings you put in environment variables**. No database required.

1. Locally: `TELEGRAM_API_ID` + `TELEGRAM_API_HASH` in `.env`, then `npm run login` (or `node scripts/login.js`).
2. Copy the printed session string into Render (or your host) as:
   - `TELEGRAM_SESSION` — primary account
   - `TELEGRAM_SESSIONS` — optional JSON array of extra accounts (different Telegram users)

Neon / Postgres is **not** used. If you previously hit Neon limits, this service does not depend on it.

---

# Auren Music API v11 — Coordinated Retrieval Engine

A Node.js API using Deezer-first discovery and a cooperative pool of Telegram music bots. Default order: `@all_music_deezer_bot`, `@SaveZu_bot`, then `@DeezerMusicBot`. It preserves the instant in-memory download and optional Litterbox mirror.

## v11 improvements

- **Recording identity and idempotency:** requests are keyed by ISRC when available; otherwise normalized title, artist and explicit version markers are used. Duplicate requests share one active or cached successful job. A successful recording is not retrieved again during its cache lifetime. Failed jobs release their identity so a retry is allowed.
- **One provider lease per recording:** Auren no longer launches every bot against the same song. The scheduler assigns one unique recording task to the least-loaded provider, preferring configured order on ties. Other idle providers take different songs. If a provider fails, the same recording is handed to the next provider; no other provider starts it concurrently.
- **Load-aware distribution:** provider queue depth is checked synchronously before assignment, so simultaneous different-song requests spread across idle bot conversations instead of piling onto the first provider.
- **Correct channel-switch state machine:** after a channel/source switch, Auren waits for a fresh or edited tracklist and clicks the matching song again. It does not assume changing the channel automatically starts the track. It can try additional exposed channel buttons after subsequent failures.
- **Post-click media boundary:** Auren records the latest message ID at the moment of selection and ignores audio that was already present in the pre-click message snapshot, even if it arrives in the same polling cycle. Same-message audio is accepted only when that selected message was edited after the click.
- **Version-aware validation:** unexpected live, remix, acoustic, instrumental, karaoke, sped-up, slowed, remastered and other marked versions are rejected rather than treated as interchangeable recordings.
- **Safer callback handling:** Telegram callback actions are awaited and timed in logs. Auren does not abandon a timed-out callback and release the chat lane while the callback may still be executing, which could corrupt the next job.
- **Cleaner job states:** provider attempts report available, queued, searching, failed, won, skipped, and not-attempted states.

## v10 improvements

- **Retrieve all search results test mode:** the dashboard adds a button that submits every currently displayed search result as its own retrieval job, in small submission batches. Each unique recording is still identity-deduplicated and routed through the coordinated provider scheduler. Individual results are tracked in Retrieval activity. This is an explicit test action and can create many jobs; use it carefully.

## v9 improvements

- **Cooperative provider pool:** configured providers have independent queues and can process different songs concurrently. v11 adds a single-provider lease per unique recording to prevent duplicate work.
- **Deezer-first discovery with Telegram fallback:** `/api/v1/search` queries Deezer first. If Deezer returns no tracks or is unavailable, Auren sends the query to every configured Telegram search bot concurrently and combines/deduplicates their tracklist results. The dashboard labels the result source and can retrieve Telegram-originated results without a Deezer track ID.
- **Live provider lanes:** `/health` reports active/waiting/pending counts per provider, and the dashboard displays provider attempts on active jobs.
- **Channel recovery:** the generic Telegram adapter recognizes common source-unavailable messages and attempts SoundCloud, then VK, when those source buttons are exposed. Provider-specific workflows beyond this supported pattern still need an adapter.

## v8 improvements

- **Multi-bot providers:** `@all_music_deezer_bot`, `@SaveZu_bot` and `@DeezerMusicBot` participate in cooperative retrieval. Add more bot usernames in `TELEGRAM_BOTS`.
- **Ignore unsolicited audio:** audio sent alongside the search-result list is ignored until Auren clicks a confidently matched result button.
- **Provider-specific query variants:** fallback providers receive a different safe query form (canonical, artist-first, then quoted title) instead of repeating the exact same failed search.
- **Audio validation:** where Telegram exposes audio metadata, Auren checks title, performer and duration against the requested track and the duration shown in the bot result list. Clear mismatches are rejected. Missing metadata is not treated as proof of a mismatch; the selected callback remains the gate.

## v7 improvements

- **Edited-message detection:** before each search, the worker snapshots recent bot-chat messages. It now detects both newly-created messages and older messages edited in place. This fixes a class of follow-up searches that were invisible to the old `message.id > firstId` rule.
- **Smarter result ranking:** compares title and artist independently, tolerates artist/title order changes, punctuation, accents, and extra YouTube metadata, penalizes version mismatches, and rejects obvious commentary/reaction content. A candidate must still show credible evidence for both title and artist.
- **Worker pool:** each independent Telegram account gets its own GramJS client, bot conversation, and serial queue. Jobs are assigned to the least-loaded worker. Separate workers can retrieve in parallel without sharing callback state.
- **Faster media transfer:** audio download requests use multiple workers/chunks where GramJS supports them.
- **Independent delivery:** the API download becomes available immediately after the audio buffer arrives. Saved Messages and Litterbox uploads continue in the background.

The matcher is deterministic heuristic scoring, not a trained AI model. No system can guarantee a correct selection if the bot's buttons omit the artist/title evidence or present ambiguous results; in that case Auren refuses to guess rather than risk delivering the wrong track.

## Critical concurrency requirement

**Each individual bot conversation must be serialized**, because two searches in the same bot chat could steal each other’s buttons or audio. Different bot conversations are independent, so one Telegram account can work with All Música, SaveZu and DeezerMusic simultaneously. Multiple Telegram accounts add more independent worker lanes per provider; they must be genuinely different accounts, not duplicate sessions of the same account.

To add independent lanes:

1. Create/login separate Telegram accounts that are permitted to use the source bot.
2. Generate a GramJS session string for each account with `npm run login` (run with that account's API credentials/login).
3. Keep the first session in `TELEGRAM_SESSION`.
4. Add the additional session strings to `TELEGRAM_SESSIONS` as a JSON array, e.g. `["SESSION_TWO","SESSION_THREE"]`.
5. Each additional session must belong to a different Telegram account. Do not duplicate the same account session. A single account can use multiple configured bot conversations, but each individual bot conversation remains serialized to avoid mixing its messages and callbacks.

The pool assigns each distinct recording to the least-loaded provider and then to that provider's least-loaded Telegram account. With one account, each bot has one safe retrieval lane; different bot conversations can process different songs concurrently. More independent Telegram accounts add parallel lanes per bot. Telegram/source-bot rate limits and Render CPU/network capacity still apply; 50 simultaneous retrievals cannot be promised by merely setting a queue value to 50.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Worker connectivity and load |
| GET | `/api/v1/search?q=...` | Deezer-first search; concurrent Telegram bot fallback when Deezer has no results |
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
- `TELEGRAM_BOTS` — JSON array or comma/newline-separated bot usernames. Default: `["all_music_deezer_bot","SaveZu_bot","DeezerMusicBot"]`. Providers are load-balanced for unique recording retrieval; Telegram fallback search still queries configured providers concurrently.
- `MAX_QUEUE_SIZE=100` (per provider, per Telegram account conversation)
- `BOT_SEARCH_TIMEOUT_MS=18000` (Telegram fallback-search window)
- `REQUEST_TIMEOUT_MS=150000`
- `MAX_AUDIO_MB=35`
- `DOWNLOAD_TTL_MS=900000`
- `LITTERBOX_EXPIRY=24h`
- `CORS_ORIGIN=*`

Never expose or commit session strings. Keep this unauthenticated API private during testing.

## Limits

Audio buffers and jobs live in RAM; Render restarts clear them. Litterbox URLs expire independently. The API does not permanently store audio. The idempotency ledger is in memory and is cleared by a Render restart; successful jobs are reused only while retained in the service cache. For sustained 50+ concurrent retrievals, provision enough independent Telegram accounts and adequate Render resources, then load-test gradually and respect source-bot rate limits.


## Adding more retrieval bots

Set `TELEGRAM_BOTS` to a JSON array in preferred order, for example:

```json
["all_music_deezer_bot", "SaveZu_bot", "another_music_bot"]
```

Auren assigns each unique recording to one least-loaded provider, using configured order to break ties. Idle providers take different recordings. A failed recording is handed to the next provider. Successful recording identities are reused while their cached job remains valid. Config-only onboarding works for bots that accept a plain text `title artist` search, return inline result buttons, and deliver a Telegram audio document with title/artist identity metadata (or a filename containing both). A bot with a different interaction pattern needs its own adapter; simply adding its username cannot make an incompatible bot flow work.
