import { createHash } from "node:crypto";

const normalize = value => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/&/g, " and ")
  .replace(/[^a-z0-9]+/g, " ")
  .trim()
  .replace(/\s+/g, " ");

const VERSION_MARKERS = [
  "remix", "acoustic", "instrumental", "karaoke", "live", "cover",
  "sped up", "slowed", "nightcore", "8d", "radio edit", "extended mix",
  "extended", "demo", "remaster", "remastered", "clean", "explicit",
  "mono", "stereo"
];

export function recordingIdentity(track = {}) {
  const isrc = normalize(track.isrc || track.ISRC || track.externalIds?.isrc).replace(/ /g, "");
  const title = normalize(track.title);
  const artist = normalize(track.artist);
  const full = normalize(`${track.title || ""} ${track.version || ""}`);
  const version = VERSION_MARKERS.filter(marker => full.includes(marker)).join(",") || "original";
  const canonical = isrc ? `isrc:${isrc}` : `track:${title}|${artist}|${version}`;
  // Stable opaque ID: useful for logs/idempotency without exposing the raw ISRC.
  return `rec_${createHash("sha256").update(canonical).digest("hex").slice(0, 24)}`;
}
