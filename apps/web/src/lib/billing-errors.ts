import {
  ApiError,
  BillingLimitCodeSchema,
  type BillingLimitCode,
  type TranslationKey,
} from "@liaoran/shared";
import { toast } from "sonner";

type Translate = (key: TranslationKey) => string;

export interface ApiQuotaError {
  error: string;
  code: BillingLimitCode;
  billingUrl?: string;
}

function parseQuotaErrorBody(body: unknown): ApiQuotaError | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const code = BillingLimitCodeSchema.safeParse(record.code);
  if (!code.success) return null;

  return {
    code: code.data,
    error:
      typeof record.error === "string"
        ? record.error
        : "Billing limit exceeded.",
    billingUrl:
      typeof record.billingUrl === "string"
        ? record.billingUrl
        : "/settings/billing",
  };
}

export function getApiQuotaError(error: unknown): ApiQuotaError | null {
  if (error instanceof ApiError) {
    return parseQuotaErrorBody(error.body);
  }
  return parseQuotaErrorBody(error);
}

export function formatApiError(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return fallback;
}

export function formatQuotaError(t: Translate, error: unknown): string | null {
  const quotaError = getApiQuotaError(error);
  if (!quotaError) return null;

  switch (quotaError.code) {
    case "ai_credits_exhausted":
      return t("billing.limit.aiCredits");
    case "feature_not_in_plan":
      return t("billing.limit.featureNotInPlan");
    case "task_count_exceeded":
      return t("billing.limit.taskCount");
    case "project_count_exceeded":
      return t("billing.limit.projectCount");
    case "workspace_file_too_large":
      return t("billing.limit.fileTooLarge");
    case "workspace_capacity_exceeded":
      return t("billing.limit.workspaceCapacity");
    default:
      return quotaError.error;
  }
}

export function showQuotaAwareErrorToast(
  t: Translate,
  error: unknown,
  fallback: string,
) {
  const quotaError = getApiQuotaError(error);
  const message = formatQuotaError(t, error) ?? formatApiError(error, fallback);

  toast.error(message, {
    action: quotaError
      ? {
          label: t("billing.limit.open"),
          onClick: () => {
            window.location.href = quotaError.billingUrl ?? "/settings/billing";
          },
        }
      : undefined,
  });
}
