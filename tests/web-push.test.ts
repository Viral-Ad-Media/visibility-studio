import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createVapidAuthorizationHeader,
  encryptWebPushPayload,
  fromBase64Url,
  generateVapidKeyPair,
  validatePushEndpoint,
} from "@/lib/web-push";
import { buildPortableOfflineHtml } from "@/lib/offline/export-html";

function toBase64Url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

describe("Web Push RFC 8291 / RFC 8292 & SSRF protection", () => {
  it("blocks non-https, localhost, credentials, and IP literal endpoints", () => {
    expect(
      validatePushEndpoint("https://fcm.googleapis.com/fcm/send/abc123"),
    ).toBe("https://fcm.googleapis.com/fcm/send/abc123");
    expect(
      validatePushEndpoint("https://web.push.apple.com/Q123/token"),
    ).toBe("https://web.push.apple.com/Q123/token");

    expect(() =>
      validatePushEndpoint("http://fcm.googleapis.com/fcm/send/abc"),
    ).toThrow(/https/);
    expect(() => validatePushEndpoint("https://localhost:8080/push")).toThrow();
    expect(() => validatePushEndpoint("https://127.0.0.1/push")).toThrow();
    expect(() => validatePushEndpoint("https://169.254.169.254/push")).toThrow();
    expect(() =>
      validatePushEndpoint("https://user:pass@fcm.googleapis.com/push"),
    ).toThrow();
  });

  it("signs verifiable ES256 VAPID Authorization headers", () => {
    const { publicKey, privateJwk } = generateVapidKeyPair();
    const privateKey = crypto.createPrivateKey({
      key: privateJwk,
      format: "jwk",
    });

    const header = createVapidAuthorizationHeader(
      "https://fcm.googleapis.com/fcm/send/xyz",
      {
        publicKey,
        privateKey,
        subject: "mailto:viraladmediacontent@gmail.com",
      },
      1_700_000_000,
    );

    expect(header.startsWith("vapid t=")).toBe(true);
    const match = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(match).not.toBeNull();
    expect(match![2]).toBe(publicKey);

    const [jwtHeader, jwtPayload, jwtSig] = match![1].split(".");
    const claims = JSON.parse(fromBase64Url(jwtPayload).toString("utf8"));
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("mailto:viraladmediacontent@gmail.com");
    expect(claims.exp).toBe(1_700_000_000 + 12 * 3600);

    const pubBytes = fromBase64Url(publicKey);
    const verifyKey = crypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: toBase64Url(pubBytes.subarray(1, 33)),
        y: toBase64Url(pubBytes.subarray(33, 65)),
      },
      format: "jwk",
    });
    const valid = crypto.verify(
      "sha256",
      Buffer.from(`${jwtHeader}.${jwtPayload}`, "ascii"),
      { key: verifyKey, dsaEncoding: "ieee-p1363" },
      fromBase64Url(jwtSig),
    );
    expect(valid).toBe(true);
  });

  it("encrypts RFC 8291 aes128gcm payloads that decrypt cleanly on a simulated browser receiver", () => {
    const receiverEcdh = crypto.createECDH("prime256v1");
    const uaPublic = receiverEcdh.generateKeys();
    const authSecret = crypto.randomBytes(16);

    const message = JSON.stringify({
      title: "Audit ready: dentists in Dallas",
      body: "10 businesses scored · 7 verified emails found.",
      url: "/app/audit/42",
    });

    const packet = encryptWebPushPayload(message, {
      p256dh: toBase64Url(uaPublic),
      auth: toBase64Url(authSecret),
    });

    // Parse RFC 8188 header: salt(16) || rs(4) || idlen(1) || as_public(idlen) || ciphertext+tag
    const salt = packet.subarray(0, 16);
    const rs = packet.readUInt32BE(16);
    const idlen = packet.readUInt8(20);
    expect(rs).toBe(4096);
    expect(idlen).toBe(65);
    const asPublic = packet.subarray(21, 21 + idlen);
    const encryptedWithTag = packet.subarray(21 + idlen);

    const sharedSecret = receiverEcdh.computeSecret(asPublic);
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

    const ciphertext = encryptedWithTag.subarray(
      0,
      encryptedWithTag.length - 16,
    );
    const authTag = encryptedWithTag.subarray(encryptedWithTag.length - 16);
    const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(authTag);
    const decryptedPadded = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    // Final byte is RFC 8188 delimiter 0x02
    expect(decryptedPadded[decryptedPadded.length - 1]).toBe(0x02);
    const plaintext = decryptedPadded
      .subarray(0, decryptedPadded.length - 1)
      .toString("utf8");
    expect(plaintext).toBe(message);
  });

  it("escapes embedded script tags in portable offline HTML downloads", () => {
    const html = buildPortableOfflineHtml({
      version: 1,
      syncedAt: "2026-11-27T12:00:00.000Z",
      account: {
        id: 1,
        name: "Acme </script><script>alert(1)</script>",
        role: "owner",
        creditBalance: 20,
      },
      stats: {
        totalAudits: 1,
        totalBusinesses: 0,
        highPriority: 0,
        verifiedEmails: 0,
        outreachDrafts: 0,
        totalCampaigns: 0,
        bookedOrWon: 0,
      },
      audits: [],
      businesses: [],
      campaigns: [],
    });

    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("\\u003c/script\\u003e");
  });
});
