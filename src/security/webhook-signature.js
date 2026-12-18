import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyWebhookSignature(rawBody, signature, secret) {
  if (!secret) return true;
  if (!Buffer.isBuffer(rawBody) || typeof signature !== "string") return false;
  if (!/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`,
    "utf8",
  );
  const actual = Buffer.from(signature, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
