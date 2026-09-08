import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import {
  PushReceiptQueue,
  pushReceiptKey,
} from "../src/scheduling/push-receipts";
import {
  checkTaskReminderPushReceipts,
  type PendingTaskReminderPushReceipt,
} from "../src/services/mobile-push";

const CHECK_AT = new Date("2035-06-02T09:15:00.000Z");
const RETRY_AT = new Date("2035-06-02T09:20:00.000Z");

function receipt(
  receiptId: string,
  checkAfterAt = CHECK_AT.toISOString(),
): PendingTaskReminderPushReceipt {
  return {
    receiptId,
    token: `ExponentPushToken[${receiptId}]`,
    deviceId: `device:${receiptId}`,
    claimId: `claim:${receiptId}`,
    checkAfterAt,
  };
}

async function withQueue(
  callback: (
    queue: PushReceiptQueue,
    storage: DurableObjectStorage,
  ) => Promise<void>,
): Promise<void> {
  const stub = env.UserData.get(env.UserData.idFromName(crypto.randomUUID()));
  await runInDurableObject(stub, async (_instance, state) => {
    await callback(new PushReceiptQueue(state.storage), state.storage);
  });
}

describe("push receipt queue", () => {
  it("persists a retry before returning due receipts and leaves future receipts alone", async () => {
    await withQueue(async (queue, storage) => {
      const due = receipt("due");
      const future = receipt("future", "2035-06-02T10:00:00.000Z");
      await queue.store([future, due]);
      expect(await queue.list()).toEqual([due, future]);

      const claimed = await queue.claimDue(CHECK_AT);
      expect(claimed).toEqual([
        {
          ...due,
          checkAfterAt: RETRY_AT.toISOString(),
          checkAttemptId: expect.any(String),
        },
      ]);
      expect(await storage.get(pushReceiptKey(due.receiptId))).toEqual(
        claimed[0],
      );
      expect(await storage.get(pushReceiptKey(future.receiptId))).toEqual(
        future,
      );
      expect(await queue.claimDue(CHECK_AT)).toEqual([]);
    });
  });

  it("acknowledges only checked receipts from this attempt", async () => {
    await withQueue(async (queue) => {
      const future = receipt("future", "2035-06-02T10:00:00.000Z");
      await queue.store([receipt("checked"), receipt("pending"), future]);
      const claimed = await queue.claimDue(CHECK_AT);

      await queue.acknowledge(claimed, ["checked", "future", "unknown"]);

      expect(await queue.list()).toEqual([
        claimed.find((entry) => entry.receiptId === "pending"),
        future,
      ]);
      await queue.acknowledge(claimed, ["pending"]);
      expect(await queue.list()).toEqual([future]);
    });
  });

  it("recovers an interrupted check from storage after constructing a new queue", async () => {
    await withQueue(async (queue, storage) => {
      await queue.store([receipt("interrupted")]);
      const firstAttempt = await queue.claimDue(CHECK_AT);

      // No acknowledgement: execution stopped after the durable claim.
      const recovered = new PushReceiptQueue(storage);
      expect(await recovered.list()).toEqual(firstAttempt);
      expect(
        await recovered.claimDue(new Date(RETRY_AT.getTime() - 1)),
      ).toEqual([]);
      const retry = await recovered.claimDue(RETRY_AT);
      expect(retry).toHaveLength(1);
      expect(retry[0].checkAttemptId).not.toBe(firstAttempt[0].checkAttemptId);
      expect(retry[0].receiptId).toBe("interrupted");
    });
  });

  it("does not let a late result remove a newer attempt", async () => {
    await withQueue(async (queue) => {
      await queue.store([receipt("slow")]);
      const firstAttempt = await queue.claimDue(CHECK_AT);
      const secondAttempt = await queue.claimDue(RETRY_AT);

      await queue.acknowledge(firstAttempt, ["slow"]);
      expect(await queue.list()).toEqual(secondAttempt);

      await queue.acknowledge(secondAttempt, ["slow"]);
      expect(await queue.list()).toEqual([]);
    });
  });

  it("does not let a late result remove a newly stored receipt with the same ID", async () => {
    await withQueue(async (queue) => {
      await queue.store([receipt("replaced")]);
      const claimed = await queue.claimDue(CHECK_AT);
      const replacement = {
        ...receipt("replaced", RETRY_AT.toISOString()),
        claimId: "new-installation-claim",
      };
      await queue.store([replacement]);

      await queue.acknowledge(claimed, ["replaced"]);

      expect(await queue.list()).toEqual([replacement]);
    });
  });

  it("claims each due receipt only once across overlapping claims", async () => {
    await withQueue(async (queue, storage) => {
      await queue.store([receipt("shared")]);
      const otherQueue = new PushReceiptQueue(storage);
      const attempts = await Promise.all([
        queue.claimDue(CHECK_AT),
        otherQueue.claimDue(CHECK_AT),
      ]);

      expect(attempts.flat()).toHaveLength(1);
      expect(await queue.list()).toEqual(attempts.flat());
    });
  });

  it("retains the durable retry after a provider failure", async () => {
    await withQueue(async (queue) => {
      await queue.store([receipt("failed")]);
      const claimed = await queue.claimDue(CHECK_AT);
      const error = new Error("provider unavailable");
      const logger = { warn: vi.fn(), error: vi.fn() };
      const checked = await checkTaskReminderPushReceipts(claimed, {
        postgres: env.HYPERDRIVE,
        userId: "receipt-queue-test",
        fetch: vi.fn(async () => {
          throw error;
        }),
        logger,
      });
      await queue.acknowledge(claimed, checked);

      expect(checked).toEqual([]);
      expect(await queue.list()).toEqual(claimed);
      expect(logger.error).toHaveBeenCalledWith(
        "mobile-push",
        "Expo push receipts failed",
        error,
      );
    });
  });
});
