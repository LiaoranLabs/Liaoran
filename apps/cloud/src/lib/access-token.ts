import { generateCookie } from "hono/cookie";

const ACCESS_TOKEN_ALG = "HS256";
const ACCESS_TOKEN_AUD = "liaoran-api";
const ACCESS_TOKEN_ISS = "liaoran";
const ACCESS_TOKEN_TYP = "liaoran-access+jwt";

export const ACCESS_TOKEN_COOKIE_NAME = "liaoran_access";
export const ACCESS_TOKEN_TTL_SECONDS = 10 * 60;

// Stateless coders are reused across requests — they're allocation-free
// to share and this runs on every authenticated request.
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

type AccessTokenEnv = Pick<Env, "BETTER_AUTH_SECRET">;
type AccessTokenCookieEnv = { IS_DEV?: string };

type AccessTokenPayload = {
  admin: boolean;
  aud: string;
  email: string;
  exp: number;
  iat: number;
  iss: string;
  name: string;
  nbf: number;
  sid: string;
  sub: string;
};

type AccessTokenHeader = {
  alg: string;
  typ: string;
};

export type AccessTokenClaims = {
  userId: string;
  email: string;
  name: string;
  admin: boolean;
  sessionId: string;
  expiresAt: number;
};

export type SignAccessTokenInput = {
  userId: string;
  email?: string;
  name?: string | null;
  admin?: boolean;
  sessionId: string;
};

type TimeOptions = {
  now?: number;
};

function nowSeconds(options?: TimeOptions): number {
  return options?.now ?? Math.floor(Date.now() / 1000);
}

function looksLikeJwt(value: string): boolean {
  return value.split(".").length === 3;
}

function getBearerToken(headers: Headers): string | null {
  const authorization = headers.get("authorization");
  const match = /^Bearer\s+(.+)$/i.exec(authorization ?? "");
  if (!match?.[1]) return null;
  const token = match[1].trim();
  return looksLikeJwt(token) ? token : null;
}

function getCookieToken(headers: Headers): string | null {
  const cookie = headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName !== ACCESS_TOKEN_COOKIE_NAME) continue;
    const token = rawValue.join("=");
    return token && looksLikeJwt(token) ? token : null;
  }
  return null;
}

export function getAccessTokenFromHeaders(headers: Headers): string | null {
  return getBearerToken(headers) ?? getCookieToken(headers);
}

export function createAccessTokenCookie(
  env: AccessTokenCookieEnv,
  token: string,
): string {
  return generateCookie(ACCESS_TOKEN_COOKIE_NAME, token, {
    httpOnly: true,
    maxAge: ACCESS_TOKEN_TTL_SECONDS,
    path: "/",
    sameSite: "Lax",
    secure: env.IS_DEV !== "1",
  });
}

export function createClearAccessTokenCookie(
  env: AccessTokenCookieEnv,
): string {
  return generateCookie(ACCESS_TOKEN_COOKIE_NAME, "", {
    expires: new Date(0),
    httpOnly: true,
    maxAge: 0,
    path: "/",
    sameSite: "Lax",
    secure: env.IS_DEV !== "1",
  });
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncodeBytes(utf8Encoder.encode(JSON.stringify(value)));
}

function base64UrlDecodeBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64UrlDecodeJson(value: string): unknown {
  const bytes = base64UrlDecodeBytes(value);
  return JSON.parse(utf8Decoder.decode(bytes));
}

// Importing the HMAC key is the same cost on every sign/verify, so cache
// it per secret at module scope — the key persists across requests in a
// warm isolate, and keying by secret keeps a rotated secret correct.
const signingKeyCache = new Map<string, Promise<CryptoKey>>();

function getSigningKey(env: AccessTokenEnv): Promise<CryptoKey> {
  const secret = env.BETTER_AUTH_SECRET;
  let key = signingKeyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey(
      "raw",
      utf8Encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    signingKeyCache.set(secret, key);
  }
  return key;
}

async function signUnsignedToken(env: AccessTokenEnv, unsigned: string) {
  const key = await getSigningKey(env);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    utf8Encoder.encode(unsigned),
  );
  return base64UrlEncodeBytes(new Uint8Array(signature));
}

async function verifySignature(
  env: AccessTokenEnv,
  unsigned: string,
  signature: string,
): Promise<boolean> {
  const key = await getSigningKey(env);
  return crypto.subtle.verify(
    "HMAC",
    key,
    base64UrlDecodeBytes(signature),
    utf8Encoder.encode(unsigned),
  );
}

function readObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid access token ${label}`);
  }
  return value as Record<string, unknown>;
}

function readString(
  value: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const field = value[key];
  if (typeof field !== "string" || !field) {
    throw new Error(`Invalid access token ${label}`);
  }
  return field;
}

function readOptionalString(value: Record<string, unknown>, key: string): string {
  const field = value[key];
  return typeof field === "string" ? field : "";
}

function readNumber(
  value: Record<string, unknown>,
  key: string,
  label: string,
): number {
  const field = value[key];
  if (typeof field !== "number" || !Number.isFinite(field)) {
    throw new Error(`Invalid access token ${label}`);
  }
  return field;
}

function readOptionalBoolean(value: Record<string, unknown>, key: string): boolean {
  return value[key] === true;
}

export async function signAccessToken(
  env: AccessTokenEnv,
  input: SignAccessTokenInput,
  options?: TimeOptions,
): Promise<string> {
  const issuedAt = nowSeconds(options);
  const header: AccessTokenHeader = {
    alg: ACCESS_TOKEN_ALG,
    typ: ACCESS_TOKEN_TYP,
  };
  const payload: AccessTokenPayload = {
    admin: input.admin === true,
    aud: ACCESS_TOKEN_AUD,
    email: input.email ?? "",
    exp: issuedAt + ACCESS_TOKEN_TTL_SECONDS,
    iat: issuedAt,
    iss: ACCESS_TOKEN_ISS,
    name: input.name ?? "",
    nbf: issuedAt,
    sid: input.sessionId,
    sub: input.userId,
  };
  const unsigned = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(
    payload,
  )}`;
  return `${unsigned}.${await signUnsignedToken(env, unsigned)}`;
}

export async function verifyAccessToken(
  env: AccessTokenEnv,
  token: string,
  options?: TimeOptions,
): Promise<AccessTokenClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid access token format");
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    throw new Error("Invalid access token format");
  }

  const header = readObject(base64UrlDecodeJson(encodedHeader), "header");
  if (
    header.alg !== ACCESS_TOKEN_ALG ||
    header.typ !== ACCESS_TOKEN_TYP
  ) {
    throw new Error("Invalid access token header");
  }

  const unsigned = `${encodedHeader}.${encodedPayload}`;
  const validSignature = await verifySignature(env, unsigned, encodedSignature);
  if (!validSignature) throw new Error("Invalid access token signature");

  const payload = readObject(base64UrlDecodeJson(encodedPayload), "payload");
  if (
    payload.iss !== ACCESS_TOKEN_ISS ||
    payload.aud !== ACCESS_TOKEN_AUD
  ) {
    throw new Error("Invalid access token claims");
  }

  const expiresAt = readNumber(payload, "exp", "expiration");
  const notBefore = readNumber(payload, "nbf", "not-before");
  const now = nowSeconds(options);
  if (now > expiresAt) throw new Error("Access token expired");
  if (now < notBefore) throw new Error("Access token not active");

  return {
    userId: readString(payload, "sub", "subject"),
    email: readOptionalString(payload, "email"),
    name: readOptionalString(payload, "name"),
    admin: readOptionalBoolean(payload, "admin"),
    sessionId: readString(payload, "sid", "session id"),
    expiresAt,
  };
}
