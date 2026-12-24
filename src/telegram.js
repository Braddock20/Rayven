import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { bestButton } from "./matching.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class TelegramMusic {
  constructor({ apiId, apiHash, session, botUsername, timeoutMs, maxAudioBytes }) {
    this.apiId = Number(apiId);
    this.apiHash = apiHash;
    this.sessionString = session;
    this.botUsername = botUsername.replace(/^@/, "");
    this.timeoutMs = timeoutMs;
    this.maxAudioBytes = maxAudioBytes;
    this.client = null;
    this.connecting = null;
  }

  async connect() {
    if (this.client?.connected) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      if (!this.apiId || !this.apiHash || !this.sessionString) {
        throw new Error("Telegram credentials are not configured. Set TELEGRAM_API_ID, TELEGRAM_API_HASH and TELEGRAM_SESSION.");
      }
      const client = new TelegramClient(
        new StringSession(this.sessionString),
        this.apiId,
        this.apiHash,
        { connectionRetries: 5, requestRetries: 2, autoReconnect: true }
      );
      await client.connect();
      if (!(await client.checkAuthorization())) {
        await client.disconnect();
        throw new Error("Telegram session is not authorized. Generate a new TELEGRAM_SESSION with npm run login.");
      }
      this.client = client;
    })();
    try { await this.connecting; } finally { this.connecting = null; }
  }

  async retrieve(trackOrQuery) {
    await this.connect();
    const bot = this.botUsername;
    const track = typeof trackOrQuery === "string"
      ? { title: trackOrQuery, artist: "", album: "" }
      : trackOrQuery;

    const searchText = [track.title, track.artist, track.album].filter(Boolean).join(" ").trim();
    if (!searchText) throw new Error("A song title or search query is required.");

    const startedAt = Date.now();
    const firstMessageId = (await this.client.getMessages(bot, { limit: 1 }))[0]?.id || 0;
    await this.client.sendMessage(bot, { message: searchText });

    let clicked = false;
    let selectedLabel = "";
    let lastSeen = new Set();

    while (Date.now() - startedAt < this.timeoutMs) {
      const messages = await this.client.getMessages(bot, { limit: 15 });
      for (const msg of [...messages].reverse()) {
        if (!msg || msg.id <= firstMessageId || lastSeen.has(msg.id)) continue;
        lastSeen.add(msg.id);

        const media = msg.media?.document;
        if (media && this.isAudio(msg)) {
          const bytes = await this.client.downloadMedia(msg, {});
          const buffer = Buffer.from(bytes);
          if (!buffer.length) continue;
          if (buffer.length > this.maxAudioBytes) throw new Error(`Audio exceeds the configured ${Math.round(this.maxAudioBytes / 1024 / 1024)} MB limit.`);
          return {
            buffer,
            filename: this.filename(track),
            mimeType: media.mimeType || "audio/mpeg",
            selectedLabel
          };
        }

        if (!clicked && msg.replyMarkup?.rows?.length) {
          const match = bestButton(track, msg.replyMarkup.rows);
          if (match && match.score >= 0.62) {
            await this.client.invoke(new Api.messages.GetBotCallbackAnswer({
              peer: bot,
              msgId: msg.id,
              data: match.button.data
            }));
            clicked = true;
            selectedLabel = match.label;
          }
        }
      }
      await sleep(1200);
    }
    if (!clicked) {
      throw new Error("No sufficiently confident matching Telegram result was found. Try a more specific search; no result was selected automatically.");
    }
    throw new Error("Telegram did not deliver an audio file before the retrieval timeout.");
  }

  isAudio(message) {
    const doc = message.media?.document;
    if (!doc) return false;
    const mime = String(doc.mimeType || "").toLowerCase();
    if (mime.startsWith("audio/")) return true;
    return (doc.attributes || []).some(attr => attr.className === "DocumentAttributeAudio");
  }

  filename(track) {
    const base = `${track.title || "track"} - ${track.artist || "audio"}`
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
      .replace(/\s+/g, " ").trim().slice(0, 140);
    return `${base || "audio"}.mp3`;
  }

  async close() {
    if (this.client) {
      await this.client.disconnect();
      this.client = null;
    }
  }
}
