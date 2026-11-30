// The three ways a vendor proves it sent a webhook. Each returns false when the secret is not set.

const enc = new TextEncoder();
const HMAC = { name: "HMAC", hash: "SHA-256" } as const;
const HEX_256 = /^[0-9a-f]{64}$/;
/** The Standard Webhooks specification allows 5 minutes. */
export const MAX_AGE_MS = 5 * 60_000;

type Bytes = Uint8Array<ArrayBuffer>;

function importKey(bytes: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", bytes, HMAC, false, ["sign", "verify"]);
}

function unhex(value: string): Bytes {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function unbase64(value: string): Bytes | null {
  try {
    return Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await importKey(enc.encode(secret)), enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A header that holds the hex HMAC-SHA256 of the raw body: cal.com, GitHub (`prefix: "sha256="`), Snitcher.
 * The runtime makes the compare, in constant time. The header carries no send time, so a copy passes again:
 * the server must drop a repeat.
 */
export async function verifyHmac(secret: string, raw: string, header: string | null, prefix = ""): Promise<boolean> {
  if (!secret || !header?.startsWith(prefix)) return false;
  const sig = header.slice(prefix.length).trim().toLowerCase();
  if (!HEX_256.test(sig)) return false;
  return crypto.subtle.verify("HMAC", await importKey(enc.encode(secret)), unhex(sig), enc.encode(raw));
}

export interface StandardHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

/**
 * Standard Webhooks (PostHog, Svix, Clerk, Resend): `webhook-signature` holds one or more
 * `v1,<base64 HMAC-SHA256 of "id.timestamp.body">`. The key is the secret, base64-decoded, with or without `whsec_`.
 */
export async function verifyStandard(secret: string, raw: string, h: StandardHeaders, nowMs: number): Promise<boolean> {
  if (!secret || !h.id || !h.timestamp || !h.signature) return false;
  if (!/^\d+$/.test(h.timestamp)) return false;
  if (Math.abs(nowMs - Number(h.timestamp) * 1000) > MAX_AGE_MS) return false;
  const keyBytes = unbase64(secret.replace(/^whsec_/, ""));
  if (!keyBytes || keyBytes.length < 24) return false;
  const key = await importKey(keyBytes);
  const message = enc.encode(`${h.id}.${h.timestamp}.${raw}`);
  for (const piece of h.signature.trim().split(/\s+/)) {
    const sig = piece.startsWith("v1,") ? unbase64(piece.slice(3)) : null;
    if (sig?.length !== 32) continue;
    if (await crypto.subtle.verify("HMAC", key, sig, message)) return true;
  }
  return false;
}

/**
 * A shared token in a header, for a vendor that does not sign. Both values go through an HMAC under a key made
 * for this call, so the time taken says nothing about the secret.
 */
export async function verifyToken(secret: string, token: string | null): Promise<boolean> {
  if (!secret || !token) return false;
  const key = await importKey(crypto.getRandomValues(new Uint8Array(32)));
  return crypto.subtle.verify("HMAC", key, await crypto.subtle.sign("HMAC", key, enc.encode(secret)), enc.encode(token));
}
