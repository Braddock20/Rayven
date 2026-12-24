import { flattenButtons } from "./matching.js";

export function messageFingerprint(msg) {
  const buttons = flattenButtons(msg.replyMarkup?.rows || [])
    .map(button => `${button.text || ""}:${Buffer.from(button.data || []).toString("base64")}`).join("|");
  const media = msg.media?.document
    ? `${msg.media.document.mimeType || ""}:${String(msg.media.document.id || "")}`
    : (msg.media?.className || "none");
  return `${msg.message || ""}#${buttons}#${media}#${msg.editDate || ""}`;
}

export function isNewOrEditedMessage(msg, baseline, firstId) {
  if (!msg) return false;
  if (msg.id > firstId) return true;
  return baseline.has(msg.id) && baseline.get(msg.id) !== messageFingerprint(msg);
}
