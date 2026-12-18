import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedMime,
  mediaKind,
  normalizeMediaMessage,
  parseDataUrl,
  parseInlineMedia,
  safeFileName,
} from "../../src/media/processor.js";

test("normalizes the current OpenWA data envelope", () => {
  const result = normalizeMediaMessage({
    data: {
      id: "message-1",
      from: "49123@c.us",
      chatId: "49123@c.us",
      body: "look",
      type: "image",
      mimetype: "image/jpeg",
      hasMedia: true,
    },
  });
  assert.equal(result.messageId, "message-1");
  assert.equal(result.text, "look");
  assert.equal(result.mime, "image/jpeg");
  assert.equal(result.hasMedia, true);
});

test("normalizes the public-style payload envelope and captions", () => {
  const result = normalizeMediaMessage({
    payload: {
      message: {
        id: "message-2",
        from: "49123@c.us",
        type: "document",
        mimetype: "application/pdf",
        caption: "receipt",
      },
    },
  });
  assert.equal(result.messageId, "message-2");
  assert.equal(result.text, "receipt");
  assert.equal(result.type, "document");
  assert.equal(result.hasMedia, true);
});

test("normalizes multiple attachment entries", () => {
  const result = normalizeMediaMessage({
    data: {
      id: "message-3",
      from: "49123@c.us",
      attachments: [
        { type: "image", mimetype: "image/jpeg", filename: "one.jpg" },
        { type: "document", mimetype: "application/pdf", filename: "two.pdf" },
      ],
    },
  });
  assert.equal(result.hasMedia, true);
  assert.equal(result.mediaItems.length, 2);
  assert.equal(result.mediaItems[1].name, "two.pdf");
});

test("normalizes OpenWA inline and omitted media metadata", () => {
  const result = normalizeMediaMessage({
    data: {
      id: "message-4",
      from: "49123@c.us",
      type: "image",
      media: { mimetype: "image/png", data: "AAE=", filename: "pixel.png" },
    },
  });
  assert.equal(result.mediaItems[0].mime, "image/png");
  assert.equal(result.mediaItems[0].data, "AAE=");
  assert.equal(result.mediaItems[0].omitted, false);
});

test("classifies audio, images, video, documents, and unknown media", () => {
  assert.equal(mediaKind({ type: "ptt", mime: "audio/ogg" }), "audio");
  assert.equal(mediaKind({ type: "image", mime: "image/jpeg" }), "image");
  assert.equal(mediaKind({ type: "video", mime: "video/mp4" }), "video");
  assert.equal(mediaKind({ type: "document", mime: "application/pdf" }), "document");
  assert.equal(mediaKind({ type: "other", mime: "application/octet-stream" }), "unknown");
});

test("parses data URLs and enforces the byte limit", () => {
  const parsed = parseDataUrl("data:image/png;base64,AAE=");
  assert.equal(parsed.mime, "image/png");
  assert.deepEqual([...parsed.buffer], [0, 1]);
  assert.throws(() => parseDataUrl("data:image/png;base64,AAE=", 1), /exceeds/);
  assert.throws(() => parseDataUrl("not-a-data-url"), /data URL/);
  assert.deepEqual([...parseInlineMedia("AAE=", "image/png").buffer], [0, 1]);
  assert.throws(() => parseInlineMedia("not!base64", "image/png"), /base64/);
});

test("uses safe generated filenames and an explicit MIME allowlist", () => {
  assert.match(safeFileName("../../receipt.pdf", "application/pdf"), /^_+receipt\.pdf$/);
  assert.equal(safeFileName("", "image/jpeg"), "attachment.jpg");
  assert.equal(isAllowedMime("image/jpeg"), true);
  assert.equal(isAllowedMime("application/octet-stream"), false);
});
