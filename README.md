# Auren Music API Lite

A minimal single-service Node.js application for Deezer discovery plus Telegram-based audio retrieval. It has no user accounts, API keys, SQL database, permanent audio bucket, or Cloudflare dependency.

## What persists / what does not

- **Persists:** Telegram authentication session, stored in the Render environment as `TELEGRAM_SESSION`.
- **Does not persist:** songs, retrieval jobs, search history, or audio files.
- Audio is downloaded into memory and returned directly to the HTTP requester.
- Requests are serialized through a small in-memory queue because one Telegram bot chat is shared. The queue is lost on restart.

Use this only for audio you are authorized to retrieve, store temporarily, and distribute. Check the Telegram bot and Deezer terms before deploying.

## Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Service and Telegram connection status |
| GET | `/api/v1/search?q=...` | Deezer track search |
| GET | `/api/v1/suggest?q=...` | Search suggestions |
| GET | `/api/v1/tracks/:id` | Track metadata |
| GET | `/api/v1/preview/:id` | Redirect to Deezer preview |
| GET | `/api/v1/retrieve/:id` | Retrieve selected Deezer track and stream audio |
| POST | `/api/v1/retrieve` | Retrieve by metadata or explicit text query |

### POST examples

Selected Deezer ID:
```json
{ "trackId": "3135556" }
```

Exact metadata:
```json
{
  "track": {
    "title": "Soundgasm",
    "artist": "Rema",
    "album": "Rave & Roses"
  }
}
```

Explicit text fallback (only when caller submits a query):
```json
{ "query": "Rema - Soundgasm" }
```

The server uses Deezer metadata for selected tracks and does not silently fall back to a text query when Deezer search returns no results.

## Local setup

Requires Node.js 20 or newer.

```bash
npm install
cp .env.example .env
```

Add your Telegram API ID and API hash to `.env`, then create a session:

```bash
npm run login
```

Complete Telegram login. Copy the printed session string into `TELEGRAM_SESSION` in `.env`. Treat it like a password. Never commit `.env`, send the session string in chat, or expose it in logs.

Run:

```bash
npm start
```

Open `http://localhost:3000`.

## Deploy to Render

1. Push this folder to a private GitHub repository.
2. Create a **Web Service** on Render from that repository.
3. Runtime: Node.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add environment variables:
   - `TELEGRAM_API_ID`
   - `TELEGRAM_API_HASH`
   - `TELEGRAM_SESSION`
   - `TELEGRAM_BOT_USERNAME` = `SaveZu_bot`
   - `MAX_CONCURRENT_RETRIEVALS` = `1`
   - `MAX_QUEUE_SIZE` = `8`
   - `REQUEST_TIMEOUT_MS` = `120000`
   - `MAX_AUDIO_MB` = `35`
7. Deploy and check `/health`.

Use an always-on instance for a continuously connected Telegram session. Free instances may sleep or restart, so they are suitable for testing rather than reliable continuous operation. No persistent disk is required for audio; the session is in an environment variable.

## Operational notes

- One retrieval at a time is intentional. Multiple simultaneous conversations with the same bot can cross-contaminate search results.
- The process keeps the audio buffer in memory until the HTTP response is sent. Keep a reasonable audio-size cap and request timeout.
- A restart clears in-flight requests and the queue. The next request reconnects using the saved session.
- If Telegram disconnects, GramJS reconnects where possible; `/health` reports the connection state.
- The result picker scores button labels against title and artist and refuses low-confidence matches. It does not blindly click the first result.
- Bot interfaces can change. Verify callback button behavior with your actual bot before treating the integration as production-ready.
- There is no public API authentication in this minimal version. Do not expose it broadly until you add access controls, request limits, and abuse protection.
