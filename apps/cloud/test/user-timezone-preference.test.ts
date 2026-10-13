import { describe, expect, it } from "vitest";

import {
  getUserTimezonePreference,
  setUserTimezonePreference,
  userTimezoneFromHeaders,
} from "../src/services/user-timezone-preference";
import { provisionTestUser } from "./user-fixture";

describe("user timezone preference", () => {
  it("reads only valid IANA zones from the request header", () => {
    expect(
      userTimezoneFromHeaders(
        new Headers({ "x-liaoran-timezone": "Asia/Shanghai" }),
      ),
    ).toBe("Asia/Shanghai");
    expect(
      userTimezoneFromHeaders(
        new Headers({ "x-liaoran-timezone": "Mars/Base" }),
      ),
    ).toBeNull();
    expect(userTimezoneFromHeaders(new Headers())).toBeNull();
  });

  it("stores and replaces the timezone in the user DB", async () => {
    const { db } = await provisionTestUser();
    expect(await getUserTimezonePreference(db)).toBeNull();

    await setUserTimezonePreference(db, "Asia/Shanghai");
    expect(await getUserTimezonePreference(db)).toBe("Asia/Shanghai");

    await setUserTimezonePreference(db, "America/New_York");
    expect(await getUserTimezonePreference(db)).toBe("America/New_York");
  });
});
