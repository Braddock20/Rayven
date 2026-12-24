# Auren Music API Lite v2

Single Node.js service for Deezer discovery and Telegram retrieval. No accounts, API keys, database, Cloudflare, or permanent audio storage.

## Retrieval behavior
- Deezer selection sends **only `title + artist`** to `@SaveZu_bot`. Album, ISRC, URL and other metadata are deliberately excluded.
- The matcher requires a strong match for both title and artist and rejects obvious vlog/reaction/review candidates. It will fail safely rather than blindly selecting an uncertain result.
- After receiving audio, GramJS sends a copy to the authenticated account's Saved Messages.
- The API holds the audio in memory and exposes a temporary download URL (15 minutes by default). Restarting Render clears jobs and temporary links. The Telegram session remains in the Render environment variable.

Use only for audio you are authorized to retrieve and distribute; respect Telegram bot/provider terms and applicable copyright rules.

## Endpoints
| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Service and Telegram status |
| GET | `/api/v1/search?q=...` | Deezer search |
| GET | `/api/v1/suggest?q=...` | Suggestions |
| GET | `/api/v1/tracks/:id` | Track metadata |
| GET | `/api/v1/preview/:id` | Deezer preview |
| GET | `/api/v1/retrieve/:id` | Start retrieval; returns job/status/download URLs |
| POST | `/api/v1/retrieve` | Start by `trackId`, `{track:{title,artist}}`, or `query:'Song - Artist'` |
| GET | `/api/v1/jobs/:id` | Poll job |
| GET | `/api/v1/download/:id` | Download completed audio |

Selected-track request returns HTTP 202 with `jobId`, `statusUrl`, and `downloadUrl`. Poll status until `completed`, then request the download URL.

## Local setup
Requires Node.js 20+.
```bash
npm install
cp .env.example .env
# Add TELEGRAM_API_ID and TELEGRAM_API_HASH, then:
npm run login
# Copy the printed session into TELEGRAM_SESSION in .env
npm start
```
Never commit or share `.env` or the Telegram session.

## Render
Create a Node Web Service; build `npm install`, start `npm start`. Set `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_SESSION`, `TELEGRAM_BOT_USERNAME=SaveZu_bot`, `MAX_QUEUE_SIZE=8`, `REQUEST_TIMEOUT_MS=150000`, `MAX_AUDIO_MB=35`, and `DOWNLOAD_TTL_MS=900000`. Use an always-on instance for persistent Telegram connectivity.

## Limits
One retrieval at a time because all jobs share one bot chat. Jobs/audio exist only in process memory. A restart clears active jobs and links. The matcher is a conservative heuristic, not a trained ML model; calibrate it against real bot result labels. The app has no public API authentication or abuse protection yet, so keep it private until those are added.
