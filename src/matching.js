const clean = value => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function tokens(value) {
  return new Set(clean(value).split(/\s+/).filter(Boolean));
}

export function similarity(expected, candidate) {
  const a = tokens(expected);
  const b = tokens(candidate);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const token of a) if (b.has(token)) common++;
  return common / a.size;
}

export function scoreCandidate(track, label) {
  const title = similarity(track.title, label);
  const artist = similarity(track.artist, label);
  const combined = `${track.title} ${track.artist}`;
  const combinedScore = similarity(combined, label);
  return Math.max((title * 0.48) + (artist * 0.42), combinedScore * 0.9);
}

export function bestButton(track, buttons) {
  const candidates = [];
  for (const row of buttons || []) {
    for (const button of row || []) {
      const label = button.text || "";
      if (!label || !button.data) continue;
      const score = scoreCandidate(track, label);
      candidates.push({ button, label, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}
