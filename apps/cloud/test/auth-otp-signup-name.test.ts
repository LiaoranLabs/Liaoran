import { PRIVACY_POLICY_VERSION } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { createAuth, DEV_VERIFICATION_OTP } from "../src/lib/auth-server";
import { routeEnv } from "./billing-helpers";

/**
 * The email-OTP route creates first-time users with `name: name || ""`
 * and our clients send no name — an empty name renders as "Unknown
 * user" on every author surface. The user.create hook must default it
 * to the email's local part.
 */
describe("email OTP signup", () => {
  it("defaults a first-time account's name to the email local part", async () => {
    const auth = await createAuth(
      routeEnv({
        IS_DEV: "1",
        BETTER_AUTH_SECRET: "test-secret",
        BETTER_AUTH_URL: "http://auth.test",
      }),
    );
    const base = "http://auth.test/api/auth";
    const jsonHeaders = {
      "Content-Type": "application/json",
      Origin: "http://auth.test",
    };

    const send = await auth.handler(
      new Request(`${base}/email-otp/send-verification-otp`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          email: "zhang.san@example.com",
          type: "sign-in",
        }),
      }),
    );
    expect(send.status).toBe(200);

    const verify = await auth.handler(
      new Request(`${base}/sign-in/email-otp`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          email: "zhang.san@example.com",
          otp: DEV_VERIFICATION_OTP,
          agreementVersion: PRIVACY_POLICY_VERSION,
        }),
      }),
    );
    expect(verify.status).toBe(200);
    const payload = (await verify.json()) as { user?: { name?: string } };
    expect(payload.user?.name).toBe("zhang.san");
  });
});
