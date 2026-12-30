export function parseBots(env) {
  let configured = [];
  if (env.TELEGRAM_BOTS) {
    try {
      const parsed = JSON.parse(env.TELEGRAM_BOTS);
      if (Array.isArray(parsed)) configured = parsed.map(String);
    } catch {
      configured = String(env.TELEGRAM_BOTS).split(/[\r\n,]+/);
    }
  }
  if (!configured.length) configured = [env.TELEGRAM_BOT_USERNAME || "all_music_deezer_bot", "SaveZu_bot"];
  // Never use DeezerMusicBot for search — same catalog as Deezer web API.
  configured = configured.filter(v => String(v).replace(/^@/, "").toLowerCase() !== "deezermusicbot");
  const seen = new Set();
  return configured.map(value => value.trim().replace(/^@/, "")).filter(value => {
    if (!value || seen.has(value.toLowerCase())) return false;
    seen.add(value.toLowerCase()); return true;
  });
}
