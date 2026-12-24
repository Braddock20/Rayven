const API = "https://api.deezer.com";

async function deezer(path) {
  const response = await fetch(`${API}${path}`, {
    headers: { "user-agent": "AurenMusicAPI/1.0" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Deezer returned HTTP ${response.status}`);
  const data = await response.json();
  if (data?.error) throw new Error(data.error.message || "Deezer API error");
  return data;
}

export async function searchTracks(query, limit = 15) {
  const q = String(query || "").trim();
  if (!q) return [];
  const data = await deezer(`/search/track?q=${encodeURIComponent(q)}&limit=${Math.min(30, Math.max(1, limit))}`);
  return (data.data || []).map(normalizeTrack);
}

export async function suggestTracks(query, limit = 8) {
  return searchTracks(query, limit);
}

export async function getTrack(id) {
  const data = await deezer(`/track/${encodeURIComponent(id)}`);
  return normalizeTrack(data);
}

export function normalizeTrack(t) {
  return {
    id: String(t.id),
    title: t.title || t.title_short || "Unknown title",
    artist: t.artist?.name || "Unknown artist",
    artistId: t.artist?.id ?? null,
    album: t.album?.title || "",
    albumId: t.album?.id ?? null,
    duration: Number(t.duration || 0),
    preview: t.preview || null,
    cover: t.album?.cover_medium || t.album?.cover || null,
    link: t.link || null,
    isrc: t.isrc || null,
    source: "deezer"
  };
}
