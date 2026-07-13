import { describe, expect, it, vi } from "vitest";
import { switchAccountAfterUnload } from "./account-switch";

describe("switchAccountAfterUnload", () => {
  it("does not switch or open the next account when unload rejects", async () => {
    const closeError = new Error("close failed");
    const switchAccount = vi.fn();
    const openAccount = vi.fn(async () => undefined);

    await expect(
      switchAccountAfterUnload({
        unload: async () => {
          throw closeError;
        },
        switchAccount,
        openAccount,
      }),
    ).rejects.toBe(closeError);

    expect(switchAccount).not.toHaveBeenCalled();
    expect(openAccount).not.toHaveBeenCalled();
  });
});
