import {
  BillingLimitCodeSchema,
  type BillingLimitCode,
} from "@liaoran/shared";
import { BillingConfigError } from "./config";

export interface BillingLimitHttpResponse {
  status: 402 | 413 | 500;
  body: {
    error: string;
    code: BillingLimitCode;
    billingUrl: "/settings/billing";
  };
}

export class BillingLimitError extends Error {
  readonly code: BillingLimitCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: BillingLimitCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "BillingLimitError";
    this.code = code;
    this.details = details;
  }
}

// Shape an arbitrary thrown value into log/detail-friendly fields.
export function errorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { errorName: error.name, message: error.message };
  }
  return { message: String(error) };
}

function entitlementFailureCode(error: unknown): BillingLimitCode {
  // A config error whose message isn't about availability means the
  // billing config itself is wrong; anything else means the entitlement
  // store couldn't be reached.
  if (
    error instanceof BillingConfigError &&
    !/unavailable/i.test(error.message)
  ) {
    return "billing_config_invalid";
  }
  return "billing_entitlement_unavailable";
}

// Single home for the "resolving an entitlement failed" → BillingLimitError
// translation, previously copy-pasted across ai-usage, workspace-quota, and
// the billing route.
export function entitlementBillingError(
  userId: string,
  error: unknown,
): BillingLimitError {
  const code = entitlementFailureCode(error);
  return new BillingLimitError(
    code,
    code === "billing_config_invalid"
      ? "Billing entitlement configuration is invalid"
      : "Billing entitlement is unavailable",
    { userId, ...errorDetails(error) },
  );
}

export function asBillingLimitError(
  error: unknown,
): BillingLimitError | null {
  if (error instanceof BillingLimitError) return error;
  if (typeof error !== "object" || error === null) return null;

  const record = error as Record<string, unknown>;
  const parsedCode = BillingLimitCodeSchema.safeParse(record.code);
  if (!parsedCode.success) return null;

  const details =
    typeof record.details === "object" && record.details !== null
      ? (record.details as Record<string, unknown>)
      : {};

  return new BillingLimitError(
    parsedCode.data,
    typeof record.message === "string"
      ? record.message
      : "Billing limit exceeded",
    details,
  );
}

function unhandledBillingLimitCode(value: never): never {
  throw new Error(`Unhandled billing limit code: ${String(value)}`);
}

export function billingLimitErrorToHttpResponse(
  error: BillingLimitError,
): BillingLimitHttpResponse {
  const billingUrl = "/settings/billing" as const;
  // Exhaustive switch — a new BillingLimitCode without a case here is a
  // compile error (via unhandledBillingLimitCode), so the mapping can't
  // silently fall through to a 500 for an unrecognized code.
  switch (error.code) {
    case "ai_credits_exhausted":
      return {
        status: 402,
        body: {
          error: "This period's AI Credits are exhausted.",
          code: error.code,
          billingUrl,
        },
      };
    case "feature_not_in_plan":
      return {
        status: 402,
        body: {
          error: "This feature is not included in your current plan.",
          code: error.code,
          billingUrl,
        },
      };
    case "task_count_exceeded":
      return {
        status: 402,
        body: {
          error: "This plan has reached its task limit.",
          code: error.code,
          billingUrl,
        },
      };
    case "project_count_exceeded":
      return {
        status: 402,
        body: {
          error: "This plan has reached its project limit.",
          code: error.code,
          billingUrl,
        },
      };
    case "workspace_file_too_large":
      return {
        status: 413,
        body: {
          error: "This file is larger than your plan allows.",
          code: error.code,
          billingUrl,
        },
      };
    case "workspace_capacity_exceeded":
      return {
        status: 402,
        body: {
          error: "This workspace has reached its storage limit.",
          code: error.code,
          billingUrl,
        },
      };
    case "billing_config_invalid":
    case "billing_entitlement_unavailable":
      // Server-side faults (bad config / unreachable entitlement store) —
      // surface the raw message at 500 so they're diagnosable.
      return {
        status: 500,
        body: {
          error: error.message || "Billing is unavailable.",
          code: error.code,
          billingUrl,
        },
      };
    default:
      return unhandledBillingLimitCode(error.code);
  }
}
