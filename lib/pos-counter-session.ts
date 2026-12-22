import { createHmac, timingSafeEqual } from "node:crypto";

const sessionSeconds = 12 * 60 * 60;
const signature = (expires: string, secret: string) =>
  createHmac("sha256", secret).update("fanzzy:pos-counter:" + expires).digest("base64url");

export function counterKeysMatch(received: string, expected: string) {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function issueCounterSession(secret: string) {
  if (!secret) throw new Error("Counter session signing is unavailable.");
  const expires = String(Math.floor(Date.now() / 1000) + sessionSeconds);
  return `pos.${expires}.${signature(expires, secret)}`;
}

export function validCounterSession(token: string, secret: string) {
  const match = /^pos\.(\d{10})\.([\w-]{43})$/.exec(token);
  return Boolean(secret && match && Number(match[1]) > Math.floor(Date.now() / 1000)
    && counterKeysMatch(match[2], signature(match[1], secret)));
}

export function isCounterApi(path: string, method: string) {
  return (path === "/admin/pos-sales" && method === "POST")
    || (path === "/admin/pos-checkout" && (method === "POST" || method === "GET"));
}
