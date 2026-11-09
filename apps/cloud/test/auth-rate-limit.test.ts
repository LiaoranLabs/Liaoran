import { env } from "cloudflare:test";
import { emailOTP } from "better-auth/plugins";
import { beforeEach, describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";
import { authRateLimits } from "../src/db/schema/global";
import { createAuth } from "../src/lib/auth-server";
import {
  allowOtpSend,
  OTP_SEND_LIMITS,
  OTP_SEND_PATHS,
  OTP_SEND_WINDOW_MS,
  pruneAuthRateLimits,
} from "../src/lib/auth-rate-limit";
import { routeEnv } from "./billing-helpers";

const T0 = new Date("2026-01-01T00:00:00Z");
const later = (ms: number) => new Date(T0.getTime() + ms);
const send = (email: string, ip: string | null = null, at = T0) =>
  allowOtpSend(env.HYPERDRIVE, { email, ip }, at);

beforeEach(async () => {
  await createGlobalDb(env.HYPERDRIVE).delete(authRateLimits);
});

describe("OTP send rate limit", () => {
  it("blocks an email after the limit and resets after the window", async () => {
    for (let i = 0; i < OTP_SEND_LIMITS.email; i += 1) {
      expect(await send("a@example.com")).toBe(true);
    }
    expect(
      await send("A@Example.com ", null, later(OTP_SEND_WINDOW_MS / 2)),
    ).toBe(false);
    expect(
      await send("a@example.com", null, later(OTP_SEND_WINDOW_MS + 1)),
    ).toBe(true);
  });

  it("blocks an IP across rotating emails", async () => {
    for (let i = 0; i < OTP_SEND_LIMITS.ip; i += 1) {
      expect(await send(`user${i}@example.com`, "203.0.113.7")).toBe(true);
    }
    expect(await send("fresh@example.com", "203.0.113.7")).toBe(false);
    expect(await send("fresh2@example.com", "198.51.100.1")).toBe(true);
  });

  it("prunes counters outside the window", async () => {
    await send("old@example.com");
    await send("new@example.com", null, later(OTP_SEND_WINDOW_MS));
    await pruneAuthRateLimits(env.HYPERDRIVE, later(OTP_SEND_WINDOW_MS + 1));
    const rows = await createGlobalDb(env.HYPERDRIVE)
      .select({ key: authRateLimits.key })
      .from(authRateLimits);
    expect(rows.map((row) => row.key)).toEqual(["otp:email:new@example.com"]);
  });

  it("covers every email OTP endpoint that sends mail", () => {
    const nonSending = [
      "/email-otp/check-verification-otp",
      "/email-otp/verify-email",
      "/sign-in/email-otp",
      "/email-otp/reset-password",
      "/email-otp/change-email",
    ];
    const paths = Object.values(
      emailOTP({ sendVerificationOTP: async () => {} }).endpoints,
    )
      .map((endpoint) => endpoint.path)
      .filter(Boolean);
    expect(paths.filter((path) => !nonSending.includes(path)).sort()).toEqual(
      [...OTP_SEND_PATHS].sort(),
    );
  });
});

describe("OTP send route", () => {
  it("returns 429 without sending once an email hits the limit", async () => {
    const sent: unknown[] = [];
    const auth = await createAuth(
      routeEnv(
        {
          IS_DEV: "0",
          BETTER_AUTH_SECRET: "test-secret",
          BETTER_AUTH_URL: "http://auth.test",
          EMAIL_FROM: "Liaoran <noreply@example.com>",
        },
        {
          SEND_EMAIL: {
            send: async (message: unknown) => {
              sent.push(message);
              return { messageId: "m" };
            },
          } as unknown as SendEmail,
        },
      ),
    );
    const request = () =>
      auth.handler(
        new Request(
          "http://auth.test/api/auth/email-otp/send-verification-otp",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: "http://auth.test",
            },
            body: JSON.stringify({
              email: "limit@example.com",
              type: "sign-in",
            }),
          },
        ),
      );

    for (let i = 0; i < OTP_SEND_LIMITS.email; i += 1) {
      expect((await request()).status).toBe(200);
    }
    const blocked = await request();
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(sent).toHaveLength(OTP_SEND_LIMITS.email);
  });
});
