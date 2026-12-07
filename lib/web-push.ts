import crypto from "node:crypto";
import { serviceDb } from "./db";
import { getSiteUrl } from "./site-url";

export type PushSubscriptionKeys = {
  p256dh: string;
  auth: string;
};

export type PushSubscriptionInput = {
  endpoint: string;
  keys: PushSubscriptionKeys;
};

export type PushNotificationPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
};

type VapidKeys = {
  publicKey: string;
  privateKey: crypto.KeyObject;
  subject: string;
};

export function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(pad), "base64");
}

/**
 * Validates that a Web Push subscription endpoint uses HTTPS and points to a
 * public push service host (blocking localhost, RFC1918, link-local, and
 * private IP literals to prevent SSRF).
 */
export function validatePushEndpoint(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Invalid push subscription endpoint URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Push subscription endpoint must use https");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Push subscription endpoint must not embed credentials");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "[::1]" ||
    host.startsWith("[fe80:") ||
    host.startsWith("[fc") ||
    host.startsWith("[fd")
  ) {
    throw new Error("Push subscription endpoint host is not allowed");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    throw new Error("Push subscription endpoint must be a domain hostname");
  }
  return parsed.toString();
}

export function generateVapidKeyPair(): {
  publicKey: string;
  privateJwk: crypto.JsonWebKey;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const privateJwk = privateKey.export({ format: "jwk" });
  const pubJwk = publicKey.export({ format: "jwk" });
  const x = fromBase64Url(pubJwk.x!);
  const y = fromBase64Url(pubJwk.y!);
  const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y]);
  return {
    publicKey: toBase64Url(uncompressed),
    privateJwk,
  };
}

export function importVapidPrivateKey(
  rawPrivate: string,
  publicKeyBase64Url: string,
): crypto.KeyObject {
  const trimmed = rawPrivate.trim();
  if (trimmed.startsWith("{")) {
    return crypto.createPrivateKey({
      key: JSON.parse(trimmed),
      format: "jwk",
    });
  }
  if (trimmed.startsWith("-----BEGIN")) {
    return crypto.createPrivateKey(trimmed);
  }
  const pubBytes = fromBase64Url(publicKeyBase64Url);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error("VAPID public key must be a 65-byte uncompressed P-256 key");
  }
  const x = toBase64Url(pubBytes.subarray(1, 33));
  const y = toBase64Url(pubBytes.subarray(33, 65));
  const d = toBase64Url(fromBase64Url(trimmed));
  return crypto.createPrivateKey({
    key: { kty: "EC", crv: "P-256", x, y, d },
    format: "jwk",
  });
}

// The push tables (vis_push_vapid_keys, vis_push_subscriptions) are part of
// the Neon schema in `neon/`, with their RLS and grants. Nothing here creates
// them at request time.

let cachedVapidKeys: VapidKeys | null = null;

export async function getVapidKeys(): Promise<VapidKeys> {
  if (cachedVapidKeys) return cachedVapidKeys;

  // RFC 8292 wants a contact the push service can reach: a mailto: address
  // from VAPID_SUBJECT, or else this deployment's own https origin.
  const subject = process.env.VAPID_SUBJECT?.trim() || getSiteUrl();
  const envPublic =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ||
    process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();

  if (envPublic && envPrivate) {
    cachedVapidKeys = {
      publicKey: envPublic,
      privateKey: importVapidPrivateKey(envPrivate, envPublic),
      subject,
    };
    return cachedVapidKeys;
  }

  const existing = (await serviceDb
    .prepare(
      "SELECT public_key, private_jwk FROM public.vis_push_vapid_keys WHERE id = 1",
    )
    .get()) as { public_key: string; private_jwk: string } | undefined;

  if (existing) {
    cachedVapidKeys = {
      publicKey: existing.public_key,
      privateKey: importVapidPrivateKey(
        existing.private_jwk,
        existing.public_key,
      ),
      subject,
    };
    return cachedVapidKeys;
  }

  const generated = generateVapidKeyPair();
  const inserted = (await serviceDb
    .prepare(
      `INSERT INTO public.vis_push_vapid_keys (id, public_key, private_jwk)
       VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET public_key = public.vis_push_vapid_keys.public_key
       RETURNING public_key, private_jwk`,
    )
    .get(
      generated.publicKey,
      JSON.stringify(generated.privateJwk),
    )) as { public_key: string; private_jwk: string };

  cachedVapidKeys = {
    publicKey: inserted.public_key,
    privateKey: importVapidPrivateKey(
      inserted.private_jwk,
      inserted.public_key,
    ),
    subject,
  };
  return cachedVapidKeys;
}

/**
 * Signs an RFC 8292 VAPID ES256 JWT for the push service origin.
 */
export function createVapidAuthorizationHeader(
  endpoint: string,
  vapid: VapidKeys,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const aud = new URL(endpoint).origin;
  const header = toBase64Url(
    Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }), "utf8"),
  );
  const payload = toBase64Url(
    Buffer.from(
      JSON.stringify({
        aud,
        exp: nowSec + 12 * 3600,
        sub: vapid.subject,
      }),
      "utf8",
    ),
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput, "ascii"), {
    key: vapid.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${signingInput}.${toBase64Url(signature)}, k=${vapid.publicKey}`;
}

/**
 * Encrypts a UTF-8 Web Push payload using RFC 8291 (`aes128gcm`) + RFC 8188.
 */
export function encryptWebPushPayload(
  plaintext: string | Uint8Array,
  keys: PushSubscriptionKeys,
): Buffer {
  const uaPublic = fromBase64Url(keys.p256dh);
  const authSecret = fromBase64Url(keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid p256dh client public key");
  }
  if (authSecret.length < 16) {
    throw new Error("Invalid Web Push auth secret");
  }

  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const sharedSecret = ecdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "ascii"),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(
    crypto.hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32),
  );

  const cek = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: aes128gcm\0", "ascii"),
      16,
    ),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: nonce\0", "ascii"),
      12,
    ),
  );

  const plainBuf =
    typeof plaintext === "string"
      ? Buffer.from(plaintext, "utf8")
      : Buffer.from(plaintext);
  const padded = Buffer.concat([plainBuf, Buffer.from([0x02])]);

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([
    cipher.update(padded),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(21 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, encrypted]);
}

export async function sendPushToSubscription(
  sub: PushSubscriptionInput,
  payload: PushNotificationPayload,
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  const endpoint = validatePushEndpoint(sub.endpoint);
  const vapid = await getVapidKeys();
  const body = encryptWebPushPayload(JSON.stringify(payload), sub.keys);
  const authorization = createVapidAuthorizationHeader(endpoint, vapid);

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(body.byteLength),
      TTL: "86400",
      Urgency: "normal",
    },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(8000),
  });

  const gone = res.status === 404 || res.status === 410;
  return { ok: res.ok, status: res.status, gone };
}

/**
 * Sends a Web Push notification to all subscribed devices belonging to an
 * account (or optionally narrowed to a single user). Automatically deletes
 * expired 404/410 subscriptions. Never throws into caller flows.
 */
export async function sendAccountPushNotification(
  accountId: number,
  payload: PushNotificationPayload,
  onlyUserId?: string,
): Promise<{ sent: number; removed: number }> {
  try {
    const rows = (onlyUserId
      ? await serviceDb
          .prepare(
            `SELECT id, endpoint, p256dh, auth
             FROM public.vis_push_subscriptions
             WHERE account_id = ? AND user_id = ?`,
          )
          .all(accountId, onlyUserId)
      : await serviceDb
          .prepare(
            `SELECT id, endpoint, p256dh, auth
             FROM public.vis_push_subscriptions
             WHERE account_id = ?`,
          )
          .all(accountId)) as {
      id: number;
      endpoint: string;
      p256dh: string;
      auth: string;
    }[];

    return await deliverToSubscriptions(rows, payload);
  } catch (err) {
    console.error("Push notification dispatch failed", {
      accountId,
      error: err instanceof Error ? err.message : "unknown",
    });
    return { sent: 0, removed: 0 };
  }
}

type SubscriptionRow = {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
};

/** Sends to each device and deletes the subscriptions the push service has dropped. */
async function deliverToSubscriptions(
  rows: SubscriptionRow[],
  payload: PushNotificationPayload,
): Promise<{ sent: number; removed: number }> {
  if (rows.length === 0) return { sent: 0, removed: 0 };

  let sent = 0;
  const staleIds: number[] = [];

  await Promise.allSettled(
    rows.map(async (row) => {
      const res = await sendPushToSubscription(
        {
          endpoint: row.endpoint,
          keys: { p256dh: row.p256dh, auth: row.auth },
        },
        payload,
      );
      if (res.ok) sent++;
      else if (res.gone) staleIds.push(row.id);
    }),
  );

  if (staleIds.length > 0) {
    await serviceDb
      .prepare("DELETE FROM public.vis_push_subscriptions WHERE id = ANY(?)")
      .run([staleIds])
      .catch(() => {});
  }

  return { sent, removed: staleIds.length };
}

/**
 * Sends a Web Push notification to every device a platform operator has
 * subscribed, whichever workspace they subscribed it from. Never throws into
 * caller flows.
 */
export async function sendOperatorPushNotification(
  payload: PushNotificationPayload,
): Promise<{ sent: number; removed: number }> {
  try {
    const rows = (await serviceDb
      .prepare(
        `SELECT s.id, s.endpoint, s.p256dh, s.auth
         FROM public.vis_push_subscriptions s
         JOIN public.vis_platform_admins a ON a.user_id = s.user_id`,
      )
      .all()) as SubscriptionRow[];
    return await deliverToSubscriptions(rows, payload);
  } catch (err) {
    console.error("Operator push notification dispatch failed", {
      error: err instanceof Error ? err.message : "unknown",
    });
    return { sent: 0, removed: 0 };
  }
}
