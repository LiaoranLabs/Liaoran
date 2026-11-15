import type { PendingTaskReminderPushReceipt } from "../services/mobile-push";

const PUSH_RECEIPT_PREFIX = "pushReceipt:";
const RECEIPT_RETRY_DELAY_MS = 5 * 60 * 1000;

export type StoredPushReceipt = PendingTaskReminderPushReceipt & {
  checkAttemptId?: string;
};

export type ClaimedPushReceipt = StoredPushReceipt & {
  checkAttemptId: string;
};

export function pushReceiptKey(receiptId: string): string {
  return `${PUSH_RECEIPT_PREFIX}${receiptId}`;
}

function compareReceipts(
  left: StoredPushReceipt,
  right: StoredPushReceipt,
): number {
  return left.checkAfterAt.localeCompare(right.checkAfterAt);
}

export class PushReceiptQueue {
  constructor(private readonly storage: DurableObjectStorage) {}

  async list(): Promise<StoredPushReceipt[]> {
    const entries = await this.storage.list<StoredPushReceipt>({
      prefix: PUSH_RECEIPT_PREFIX,
    });
    return [...entries.values()].sort(compareReceipts);
  }

  async store(receipts: PendingTaskReminderPushReceipt[]): Promise<void> {
    await Promise.all(
      receipts.map(({ receiptId, token, deviceId, claimId, checkAfterAt, ownerUserId }) =>
        this.storage.put(pushReceiptKey(receiptId), {
          ...(ownerUserId ? { ownerUserId } : {}),
          receiptId,
          token,
          deviceId,
          claimId,
          checkAfterAt,
        }),
      ),
    );
  }

  async claimDue(now: Date): Promise<ClaimedPushReceipt[]> {
    return this.storage.transaction(async (transaction) => {
      const entries = await transaction.list<StoredPushReceipt>({
        prefix: PUSH_RECEIPT_PREFIX,
      });
      const checkAfterAt = new Date(
        now.getTime() + RECEIPT_RETRY_DELAY_MS,
      ).toISOString();
      const claimed = [...entries.values()]
        .filter((receipt) => Date.parse(receipt.checkAfterAt) <= now.getTime())
        .sort(compareReceipts)
        .map((receipt) => ({
          ...receipt,
          checkAfterAt,
          checkAttemptId: crypto.randomUUID(),
        }));

      // Keep a durable retry until the provider result is acknowledged.
      await Promise.all(
        claimed.map((receipt) =>
          transaction.put(pushReceiptKey(receipt.receiptId), receipt),
        ),
      );
      return claimed;
    });
  }

  async acknowledge(
    claimed: ClaimedPushReceipt[],
    checkedIds: readonly string[],
  ): Promise<void> {
    const checked = new Set(checkedIds);
    await this.storage.transaction(async (transaction) => {
      for (const receipt of claimed) {
        if (!checked.has(receipt.receiptId)) continue;
        const key = pushReceiptKey(receipt.receiptId);
        const current = await transaction.get<StoredPushReceipt>(key);
        if (current?.checkAttemptId === receipt.checkAttemptId) {
          await transaction.delete(key);
        }
      }
    });
  }
}
