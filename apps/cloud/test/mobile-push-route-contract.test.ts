import { describe, expect, it } from "vitest";

import { mobileRouter } from "../src/routes/mobile";
import mobileSource from "../src/routes/mobile.ts?raw";
import workerSource from "../src/worker.ts?raw";

describe("mobile push routes", () => {
  it("exports the authenticated mobile router", () => {
    expect(mobileRouter).toBeTruthy();
  });

  it("worker mounts the mobile API router", () => {
    expect(workerSource).toContain(
      'import { mobileRouter } from "./routes/mobile"',
    );
    expect(workerSource).toContain('app.route("/api/mobile", mobileRouter)');
  });

  it("uses the authenticated push-token registration contract", () => {
    expect(mobileSource).toContain("RegisterPushTokenInput");
    expect(mobileSource).toContain("RevokePushTokenInput");
    expect(mobileSource).toContain("withAuthedUser");
    expect(mobileSource).not.toContain("withAuthedTenantDb");
    expect(mobileSource).toContain("registerDevicePushToken");
    expect(mobileSource).toContain("revokeDevicePushToken");
    expect(mobileSource).toContain("c.env.HYPERDRIVE");
    expect(mobileSource).toContain("user.id");
    expect(mobileSource).toContain("claimId: row.claimId");
    expect(mobileSource).toContain("claimId: input.claimId");
    expect(mobileSource).toContain('"/push-tokens"');
    expect(mobileSource).toContain('"/push-tokens/:token"');
    expect(mobileSource).not.toContain("sendPush");
    expect(mobileSource).not.toContain("Expo Push");
  });
});
