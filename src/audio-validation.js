const normalize = value => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function matchesAudioMetadata(track, metadata) {
  const title = normalize(track?.title), artist = normalize(track?.artist);
  const audioTitle = normalize(metadata?.title), performer = normalize(metadata?.performer);
  const filename = normalize(metadata?.filename);
  if (!title || !artist || (!audioTitle && !performer && !filename)) return false;
  if (audioTitle && !audioTitle.includes(title)) return false;
  if (performer && !performer.includes(artist)) return false;
  const titlePresent = Boolean(audioTitle.includes(title) || filename.includes(title));
  const artistPresent = Boolean(performer.includes(artist) || filename.includes(artist));
  return titlePresent && artistPresent;
}

export function durationMatches(listDuration, fileDuration) {
  if (!listDuration || !fileDuration) return true;
  return Math.abs(listDuration - fileDuration) <= Math.max(12, listDuration * 0.10);
}

export function mayAcceptAudio({ clicked, clickedAt, messageTime }) {
  if (!clicked) return false;
  // Telegram message dates have one-second precision; allow the click's
  // current second and rely on metadata validation to reject unrelated media.
  if (messageTime && clickedAt && messageTime < Math.floor(clickedAt / 1000) * 1000 - 1000) return false;
  return true;
}
