const BASE = "/api";

interface ZodIssue {
  path?: unknown[];
  message?: string;
}

// Servers return errors in a few different shapes — bare {error: "msg"},
// {error: {message}}, or a Hono-zod-validator {success:false, error:
// {issues, name:"ZodError"}}. Coerce all of them to one readable string;
// otherwise the toast that does `e.message` ends up showing
// "[object Object]" because new Error(<object>) stringifies via toString.
function extractErrorMessage(body: unknown, status: number): string {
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

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(extractErrorMessage(body, res.status));
  }

  return res.json();
}

export const api = {
  get: <T>(path: string) => fetchJson<T>(path),
  post: <T>(path: string, data?: unknown) =>
    fetchJson<T>(path, { method: "POST", body: JSON.stringify(data) }),
  patch: <T>(path: string, data?: unknown) =>
    fetchJson<T>(path, { method: "PATCH", body: JSON.stringify(data) }),
  put: <T>(path: string, data?: unknown) =>
    fetchJson<T>(path, { method: "PUT", body: JSON.stringify(data) }),
  delete: <T>(path: string) =>
    fetchJson<T>(path, { method: "DELETE" }),
};
