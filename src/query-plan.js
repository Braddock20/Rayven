const clean = value => String(value || "").replace(/\s+/g, " ").trim();

export function buildQueryVariants(track) {
  const title = clean(track?.title);
  const artist = clean(track?.artist);
  if (!title || !artist) return [];
  const base = `${title} ${artist}`;
  const variants = [
    { query: base, reason: "canonical" },
    { query: `${artist} ${title}`, reason: "artist-first" },
    { query: `"${title}" ${artist}`, reason: "quoted-title" }
  ];
  const simplifiedTitle = title.replace(/\s*\((?:feat\.?(?:uring)?|ft\.?)\s+[^)]*\)/ig, "").replace(/\s*\[(?:feat\.?(?:uring)?|ft\.?)\s+[^\]]*\]/ig, "").trim();
  if (simplifiedTitle && simplifiedTitle.toLowerCase() !== title.toLowerCase()) {
    variants.push({ query: `${simplifiedTitle} ${artist}`, reason: "title-without-featured-artist" });
  }
  const seen = new Set();
  return variants.filter(item => {
    const key = item.query.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
