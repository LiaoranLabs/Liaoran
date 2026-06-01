import { describe, expect, it } from "vitest";
import {
  createAppleClientSecret,
  resolveAppleClientSecretForAuth,
} from "../src/lib/auth-server";

function base64UrlDecodeJson(value: string): unknown {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}

function base64UrlDecodeBytes(value: string): Buffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  return Buffer.from(padded, "base64");
}

function toPem(pkcs8: ArrayBuffer): string {
  const base64 = Buffer.from(pkcs8).toString("base64");
  const lines = base64.match(/.{1,64}/g) ?? [];
  return [
    "-----BEGIN PRIVATE KEY-----",
    ...lines,
    "-----END PRIVATE KEY-----",
  ].join("\n");
}

describe("createAppleClientSecret", () => {
  it("signs an Apple client secret JWT from the configured private key", async () => {
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);
    const issuedAt = 1_700_000_000;

    const token = await createAppleClientSecret({
      clientId: "com.liaoran.web",
      teamId: "TEAM123456",
      keyId: "KEY1234567",
      privateKey: toPem(pkcs8),
      issuedAt,
    });

    const [header, payload, signature] = token.split(".");

    expect(base64UrlDecodeJson(header)).toEqual({
      alg: "ES256",
      kid: "KEY1234567",
    });
    expect(base64UrlDecodeJson(payload)).toEqual({
      iss: "TEAM123456",
      iat: issuedAt,
      exp: issuedAt + 60 * 60 * 24 * 175,
      aud: "https://appleid.apple.com",
      sub: "com.liaoran.web",
    });
    expect(base64UrlDecodeBytes(signature)).toHaveLength(64);
  });

  it("does not throw during auth setup when Apple dynamic signing is invalid", async () => {
    await expect(
      resolveAppleClientSecretForAuth({
        APPLE_CLIENT_ID: "com.liaoran.web",
        APPLE_TEAM_ID: "TEAM123456",
        APPLE_KEY_ID: "KEY1234567",
        APPLE_PRIVATE_KEY: "not-a-valid-p8-key",
      }),
    ).resolves.toBeUndefined();
  });

  it("prefers dynamic signing over a stale static Apple client secret", async () => {
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);

    const token = await resolveAppleClientSecretForAuth({
      APPLE_CLIENT_ID: "com.liaoran.web",
      APPLE_CLIENT_SECRET: "stale.static.secret",
      APPLE_TEAM_ID: "TEAM123456",
      APPLE_KEY_ID: "KEY1234567",
      APPLE_PRIVATE_KEY: toPem(pkcs8),
    });

    expect(token).toBeDefined();
    expect(token).not.toBe("stale.static.secret");
    const [, payload] = token!.split(".");
    expect(base64UrlDecodeJson(payload)).toMatchObject({
      sub: "com.liaoran.web",
      iss: "TEAM123456",
    });
  });
});
