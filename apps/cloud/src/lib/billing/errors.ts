import {
  BillingLimitCodeSchema,
  type BillingLimitCode,
} from "@liaoran/shared";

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

export function billingLimitErrorToHttpResponse(
  error: BillingLimitError,
): BillingLimitHttpResponse {
  if (error.code === "ai_credits_exhausted") {
    return {
      status: 402,
      body: {
        error: "This period's AI Credits are exhausted.",
        code: error.code,
        billingUrl: "/settings/billing",
      },
    };
  }

  if (error.code === "workspace_file_too_large") {
    return {
      status: 413,
      body: {
        error: "This file is larger than your plan allows.",
        code: error.code,
        billingUrl: "/settings/billing",
      },
    };
  }

  if (error.code === "workspace_capacity_exceeded") {
    return {
      status: 402,
      body: {
        error: "This workspace has reached its storage limit.",
        code: error.code,
        billingUrl: "/settings/billing",
      },
    };
  }

  return {
    status: 500,
    body: {
      error: error.message || "Billing is unavailable.",
      code: error.code,
      billingUrl: "/settings/billing",
    },
  };
}
