import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyWebhookSignature } from "../../src/security/webhook-signature.js";

test("accepts a valid OpenWA HMAC signature", () => {
  const body = Buffer.from('{"event":"message.received"}');
  const signature = `sha256=${createHmac("sha256", "test-secret").update(body).digest("hex")}`;
  assert.equal(verifyWebhookSignature(body, signature, "test-secret"), true);
});

test("rejects missing, malformed, or invalid signatures", () => {
  const body = Buffer.from("{}");
  assert.equal(verifyWebhookSignature(body, undefined, "test-secret"), false);
  assert.equal(verifyWebhookSignature(body, "sha256=bad", "test-secret"), false);
  assert.equal(verifyWebhookSignature(body, "sha256=" + "0".repeat(64), "test-secret"), false);
});

test("does not require a signature when no secret is configured", () => {
  assert.equal(verifyWebhookSignature(Buffer.from("{}"), undefined, ""), true);
});
