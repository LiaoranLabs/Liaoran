interface ZodIssue {
  path?: unknown[];
  message?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

// Servers return errors in a few different shapes — bare {error: "msg"},
// {error: {message}}, or a Hono-zod-validator {success:false, error:
// {issues, name:"ZodError"}}. Coerce all of them to one readable string;
// otherwise the toast that does `e.message` ends up showing
// "[object Object]" because new Error(<object>) stringifies via toString.
export function extractErrorMessage(body: unknown, status: number): string {
  if (!body || typeof body !== "object") return `HTTP ${status}`;
  const record = body as Record<string, unknown>;

  const err = record.error;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const errRecord = err as { issues?: ZodIssue[]; message?: string };
    if (Array.isArray(errRecord.issues) && errRecord.issues.length > 0) {
      return errRecord.issues
        .map((issue) => {
          const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
          return path
            ? `${path}: ${issue.message ?? ""}`
            : issue.message ?? "";
        })
        .filter(Boolean)
        .join("; ");
    }
    if (typeof errRecord.message === "string") return errRecord.message;
  }

  if (typeof record.message === "string") return record.message;
  return `HTTP ${status}`;
}
