export function parseSessions(env) {
  let extra = [];
  if (env.TELEGRAM_SESSIONS) {
    try {
      const parsed = JSON.parse(env.TELEGRAM_SESSIONS);
      extra = Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      extra = env.TELEGRAM_SESSIONS.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    }
  }
  const all = [env.TELEGRAM_SESSION, ...extra].map(s => String(s || "").trim()).filter(Boolean);
  return [...new Set(all)];
}
