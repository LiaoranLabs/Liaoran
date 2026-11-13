import {
  AiConsentRequiredError,
  DEFAULT_LEGAL_CONFIG,
  LegalConfigSchema,
  PRIVACY_POLICY_VERSION,
} from "@liaoran/shared";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { PostgresStore, type PostgresBinding } from "../db/postgres";
import { envString } from "../lib/billing/config";
import { assertAccountAvailable } from "../lib/account-state";

export const AGREEMENT_PREFERENCE_KEY = "account:agreement";
const ConsentPreferenceSchema = z.object({
  version: z.literal(PRIVACY_POLICY_VERSION),
  acceptedAt: z.iso.datetime(),
});

export function readLegalConfig(env: unknown) {
  const raw = envString(env, "LEGAL_CONFIG_JSON");
  try {
    return LegalConfigSchema.parse(
      raw ? JSON.parse(raw) : DEFAULT_LEGAL_CONFIG,
    );
  } catch {
    throw new HTTPException(503, {
      message: "Privacy information is temporarily unavailable",
    });
  }
}

export function getRegistrationAgreement(env: unknown) {
  const providers = [...new Set(readLegalConfig(env).aiProviders)].sort();
  return { version: PRIVACY_POLICY_VERSION, providers };
}

export async function hasAcceptedAgreement(
  postgres: PostgresBinding,
  userId: string,
): Promise<boolean> {
  const [row] = await new PostgresStore(postgres, userId).sql.exec(
    `SELECT value FROM user_preferences WHERE key = $1`,
    AGREEMENT_PREFERENCE_KEY,
  );
  try {
    return ConsentPreferenceSchema.safeParse(JSON.parse(String(row?.value)))
      .success;
  } catch {
    return false;
  }
}

export async function acceptRegistrationAgreement(
  postgres: PostgresBinding,
  userId: string,
  version: string,
): Promise<void> {
  if (version !== PRIVACY_POLICY_VERSION)
    throw new HTTPException(409, {
      message: "Privacy information changed. Please review it again.",
    });
  const now = new Date().toISOString();
  await new PostgresStore(postgres, userId).sql.exec(
    `INSERT INTO user_preferences (key, value, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (tenant_key, key) DO UPDATE
     SET value = excluded.value, updated_at = excluded.updated_at`,
    AGREEMENT_PREFERENCE_KEY,
    JSON.stringify({ version, acceptedAt: now }),
    now,
  );
}

export async function assertAiConsent(
  postgres: PostgresBinding,
  userId: string,
): Promise<void> {
  await assertAccountAvailable(postgres, userId);
  if (!(await hasAcceptedAgreement(postgres, userId)))
    throw new AiConsentRequiredError();
}
