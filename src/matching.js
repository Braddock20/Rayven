const normalize = value => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const tokens = value => normalize(value).split(/\s+/).filter(Boolean);
function coverage(expected, candidate) {
  const a = [...new Set(tokens(expected))], b = new Set(tokens(candidate));
  return a.length ? a.filter(x => b.has(x)).length / a.length : 0;
}
const bad = new Set(["vlog","reaction","reacts","review","commentary","explained","analysis","interview","podcast","tutorial","challenge","prank"]);
export function scoreCandidate(track, label) {
  const titleScore = coverage(track.title, label), artistScore = coverage(track.artist, label);
  const unrelated = tokens(label).some(x => bad.has(x));
  return { titleScore, artistScore, eligible: titleScore >= .8 && artistScore >= .75 && !unrelated,
    score: titleScore * .55 + artistScore * .45 - (unrelated ? .5 : 0) };
}
export function bestButton(track, rows) {
  const options=[];
  for (const row of rows || []) for (const button of row || []) {
    const label=String(button.text || "").trim(); if (!label || !button.data) continue;
    options.push({button,label,...scoreCandidate(track,label)});
  }
  options.sort((a,b)=>b.score-a.score);
  return options[0]?.eligible ? options[0] : null;
}
