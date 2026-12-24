const normalize = value => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/&/g, " and ")
  .replace(/\b(feat(?:uring)?|ft)\b/g, " ")
  .replace(/[^a-z0-9]+/g, " ").trim();
const tokens = value => normalize(value).split(/\s+/).filter(Boolean);
const BAD_CONTEXT = new Set(["vlog","reaction","reacts","review","commentary","explained","analysis","interview","podcast","tutorial","challenge","prank"]);
const VERSION_WORDS = new Set(["remix","acoustic","instrumental","karaoke","live","cover","sped","slowed","nightcore","8d"]);

function tokenCoverage(expected, candidate) {
  const wanted = [...new Set(tokens(expected))];
  const available = new Set(tokens(candidate));
  if (!wanted.length) return 0;
  return wanted.filter(token => available.has(token)).length / wanted.length;
}
function phraseBonus(expected, candidate) {
  const a = normalize(expected), b = normalize(candidate);
  return a && b.includes(a) ? 0.12 : 0;
}
function versionPenalty(title, label) {
  const expected = new Set(tokens(title));
  const actual = new Set(tokens(label));
  for (const word of VERSION_WORDS) if (actual.has(word) && !expected.has(word)) return 0.12;
  return 0;
}

export function flattenButtons(rows) {
  const out = [];
  for (const row of rows || []) {
    const buttons = Array.isArray(row) ? row : (row?.buttons || []);
    for (const button of buttons) out.push(button);
  }
  return out;
}

export function scoreCandidate(track, label) {
  const titleScore = Math.min(1, tokenCoverage(track.title, label) + phraseBonus(track.title, label));
  const artistScore = Math.min(1, tokenCoverage(track.artist, label) + phraseBonus(track.artist, label));
  const words = new Set(tokens(label));
  const unrelated = [...BAD_CONTEXT].some(word => words.has(word));
  const penalty = versionPenalty(track.title, label);
  const score = titleScore * 0.56 + artistScore * 0.44 - (unrelated ? 0.55 : 0) - penalty;
  // Require evidence for BOTH fields. Extra YouTube metadata is tolerated;
  // it is not allowed to compensate for a missing artist or title.
  const eligible = titleScore >= 0.67 && artistScore >= 0.67 && !unrelated && score >= 0.70;
  return { titleScore, artistScore, score, eligible, unrelated, versionPenalty: penalty };
}

export function rankButtons(track, rows) {
  return flattenButtons(rows)
    .map(button => {
      const label = String(button?.text || "").trim();
      return { button, label, ...scoreCandidate(track, label) };
    })
    .filter(item => item.label && item.button?.data != null)
    .sort((a, b) => b.score - a.score);
}

export function bestButton(track, rows) {
  const ranked = rankButtons(track, rows);
  return ranked.find(item => item.eligible) || null;
}


export function parseBotTrackLabel(rawLabel, provider="") {
  const cleaned=String(rawLabel||"")
    .replace(/^\s*[•·]\s*/,"")
    .replace(/^\s*\d{1,2}:\d{2}\s*[•·-]\s*/,"")
    .replace(/^\s*[#№]?\d+[.)]?\s*/,"")
    .replace(/^\s*[•·]\s*/,"")
    .replace(/^\s*\d{1,2}:\d{2}\s*[•·-]\s*/,"")
    .replace(/^▶️?\s*/,"")
    .trim();
  if(!cleaned || /^(more tracks|close|deezer|soundcloud|vk|listen|lyrics|artist|next|previous|back|menu)$/i.test(cleaned)) return null;
  const split=cleaned.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if(!split || cleaned.length<5) return null;
  const titleFirst=String(provider).toLowerCase()==="all_music_deezer_bot";
  return {label:cleaned,title:(titleFirst?split[1]:split[2]).trim(),artist:(titleFirst?split[2]:split[1]).trim()};
}
