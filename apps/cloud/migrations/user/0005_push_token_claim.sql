-- A token/device registration is a versioned ownership claim. Nullable keeps
-- pre-migration cache rows readable; delivery rejects rows without a claim.
ALTER TABLE `device_push_tokens` ADD COLUMN `claim_id` text;
