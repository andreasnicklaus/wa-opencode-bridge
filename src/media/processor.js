const DEFAULT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/3gpp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

export const DEFAULT_MAX_MEDIA_BYTES = 20 * 1024 * 1024;

export function unwrapWebhookMessage(body) {
  return body?.data || body?.payload?.message || body || null;
}

export function normalizeMediaMessage(body) {
  const message = unwrapWebhookMessage(body);
  if (!message) return null;

  const type = String(message.type || "").toLowerCase();
  const mime = message.mimetype || message.mimeType || message.media?.mimetype || message.mediaData?.mimetype || null;
  const hasMedia = Boolean(
    message.hasMedia || message.isMedia || message.mediaData ||
      message.media || Array.isArray(message.attachments) || Array.isArray(message.media) || mime ||
      ["image", "video", "audio", "ptt", "document", "sticker"].includes(type),
  );
  const text = message.body || message.text || message.caption || "";
  const rawMedia = Array.isArray(message.attachments)
    ? message.attachments
    : Array.isArray(message.media)
      ? message.media
      : message.media
        ? [message.media]
      : hasMedia
        ? [message]
        : [];
  const mediaItems = rawMedia.map((item) => ({
    message: item.message || message,
    type: String(item.type || type).toLowerCase(),
    mime: item.mimetype || item.mimeType || item.mime || mime || null,
    name: item.filename || item.fileName || item.name || message.filename || message.fileName,
    data: item.data || null,
    omitted: Boolean(item.omitted),
    sizeBytes: item.sizeBytes,
  }));

  return {
    message,
    senderJid: message.from || message.sender?.id || "",
    chatId: message.chatId || message.from || "",
    messageId: message.id || "",
    text,
    type,
    mime,
    hasMedia,
    mediaItems,
    quoted: message.quotedMessage || message.metadata?.quotedMessage || null,
  };
}

export function mediaKind(media) {
  const type = String(media.type || "").toLowerCase();
  const mime = String(media.mime || "").toLowerCase();
  if (type === "audio" || type === "ptt" || mime.startsWith("audio/")) return "audio";
  if (type === "image" || mime.startsWith("image/")) return "image";
  if (type === "video" || mime.startsWith("video/")) return "video";
  if (
    type === "document" ||
    [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ].includes(mime)
  ) return "document";
  if (type === "sticker") return "sticker";
  return "unknown";
}

export function isAllowedMime(mime, allowed = DEFAULT_MIME_TYPES) {
  return Boolean(mime) && allowed.includes(mime.toLowerCase());
}

export function safeFileName(name, mime, fallback = "attachment") {
  const clean = String(name || "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 100);
  if (clean) return clean;
  const extension = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
    "audio/ogg": ".ogg",
  }[String(mime || "").toLowerCase()] || "";
  return `${fallback}${extension}`;
}

export function parseDataUrl(value, maxBytes = DEFAULT_MAX_MEDIA_BYTES) {
  if (typeof value !== "string") throw new Error("OpenWA media response was not a data URL");
  const match = value.match(/^data:([^,]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new Error("OpenWA media response was not a base64 data URL");
  const buffer = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (!buffer.length) throw new Error("OpenWA returned empty media");
  if (buffer.length > maxBytes) throw new Error(`media exceeds ${maxBytes} byte limit`);
  return { mime: match[1].split(";")[0].toLowerCase(), buffer };
}

export function parseInlineMedia(value, mime, maxBytes = DEFAULT_MAX_MEDIA_BYTES) {
  if (typeof value !== "string" || !value) throw new Error("OpenWA did not include media data");
  if (value.startsWith("data:")) return parseDataUrl(value, maxBytes);
  const encoded = value.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error("OpenWA media data was not valid base64");
  }
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length) throw new Error("OpenWA returned empty media");
  if (buffer.length > maxBytes) throw new Error(`media exceeds ${maxBytes} byte limit`);
  return { mime: String(mime || "application/octet-stream").toLowerCase(), buffer };
}

export function mediaConfig(env = process.env) {
  return {
    sttUrl: env.STT_URL || "",
    sttModel: env.STT_MODEL || "whisper-1",
    maxBytes: Number(env.MAX_MEDIA_BYTES || DEFAULT_MAX_MEDIA_BYTES),
    maxAggregateBytes: Number(env.MAX_MEDIA_AGGREGATE_BYTES || 50 * 1024 * 1024),
    maxAttachments: Number(env.MAX_MEDIA_ATTACHMENTS || 10),
    requestTimeoutMs: Number(env.MEDIA_REQUEST_TIMEOUT_MS || 30000),
    allowedMime: (env.MEDIA_ALLOWED_MIME || DEFAULT_MIME_TYPES.join(","))
      .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean),
  };
}
