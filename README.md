# Auren Music API Lite v4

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

Selected-track request returns HTTP 202 with `jobId`, `statusUrl`, and `downloadUrl`. Poll status until `completed`, then GET the returned `downloadUrl`. The dashboard now fetches the audio as a Blob before triggering the device download. Cross-origin browser clients are supported by permissive CORS by default (`CORS_ORIGIN=*`); set a specific origin for production. The download response includes content type, content length, and an attachment filename.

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
Create a Node Web Service; build `npm install`, start `npm start`. Set `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_SESSION`, `TELEGRAM_BOT_USERNAME=SaveZu_bot`, `MAX_QUEUE_SIZE=8`, `REQUEST_TIMEOUT_MS=150000`, `MAX_AUDIO_MB=35`, and `DOWNLOAD_TTL_MS=900000`, and optionally `CORS_ORIGIN=*` (or your frontend origin). Use an always-on instance for persistent Telegram connectivity.

## Limits
One retrieval at a time because all jobs share one bot chat. Jobs/audio exist only in process memory. A restart clears active jobs and links. The matcher is a conservative deterministic heuristic, not a trained ML model. It ranks candidate buttons using title and artist token coverage and fails closed when confidence is insufficient; it does not guarantee a correct match for every unusual label. The app has no public API authentication or abuse protection yet, so keep it private until those are added.


## Example API client flow
1. `GET /api/v1/retrieve/DEEZER_TRACK_ID` (or `POST /api/v1/retrieve`) returns HTTP 202 and a `statusUrl`.
2. Poll `GET statusUrl` until `status` is `completed` or `failed`.
3. When completed, GET `downloadUrl` and save the response body as the audio file. The API does not push a file into an arbitrary caller's chat; it serves the file over HTTP for the caller's app/client to download or forward.

Example (shell):
```sh
curl -s https://YOUR-SERVICE.onrender.com/api/v1/retrieve/DEEZER_TRACK_ID
# Poll the returned statusUrl until completed, then:
curl -L -o song.mp3 https://YOUR-SERVICE.onrender.com/api/v1/download/JOB_ID
```
