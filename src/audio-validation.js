const normalize = value => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const VERSION_MARKERS = ["remix", "acoustic", "instrumental", "karaoke", "live", "cover", "sped up", "slowed", "nightcore", "8d", "radio edit", "extended", "demo", "remaster", "remastered", "clean", "explicit", "mono", "stereo"];

export function matchesAudioMetadata(track, metadata) {
  const title = normalize(track?.title), artist = normalize(track?.artist);
  const audioTitle = normalize(metadata?.title), performer = normalize(metadata?.performer);
  const filename = normalize(metadata?.filename);
  if (!title || !artist || (!audioTitle && !performer && !filename)) return false;
  if (audioTitle && !audioTitle.includes(title)) return false;
  if (performer && !performer.includes(artist)) return false;
  const titlePresent = Boolean(audioTitle.includes(title) || filename.includes(title));
  const artistPresent = Boolean(performer.includes(artist) || filename.includes(artist));
  if (!titlePresent || !artistPresent) return false;
  const expectedText = normalize(track?.title);
  const actualText = `${audioTitle} ${filename}`;
  const expectedVersions = VERSION_MARKERS.filter(marker => expectedText.includes(marker));
  const actualVersions = VERSION_MARKERS.filter(marker => actualText.includes(marker));
  // Version mismatches are rejected in both directions: do not substitute a
  // remix/live/acoustic file for an original, or an original for a requested remix.
  if (expectedVersions.some(marker => !actualVersions.includes(marker))) return false;
  if (actualVersions.some(marker => !expectedVersions.includes(marker))) return false;
  return true;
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

export function arrivedAfterSelection({ messageId, maxMessageIdAtClick, selectedMessageId, editDate, clickedAt }) {
  if (Number(messageId || 0) > Number(maxMessageIdAtClick || 0)) return true;
  // Some bots edit the selected result message itself into an audio message.
  return Number(messageId || 0) === Number(selectedMessageId || -1)
    && Number(editDate || 0) * 1000 >= Number(clickedAt || 0) - 1000;
}
