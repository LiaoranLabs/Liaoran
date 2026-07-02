/**
 * Structured JSON logging for Workers Logs.
 *
 * Every line ships to the dashboard as a single JSON object so it can
 * be filtered by `tag`, `msg`, or any custom field. Free-text logs end
 * up as opaque bytes in the message column and can't be searched.
 *
 * Conventions:
 *   - `tag` is a stable identifier ("LiaoranTaskAgent", "purge-artifacts",
 *     "provisionUser") so dashboard filters group related lines.
 *   - `msg` is a short human-readable summary; keep it stable across
 *     calls so log queries can match on it.
 *   - everything else goes in `fields` and is merged into the line.
 *   - `error` accepts an unknown — we extract message + stack so the
 *     log line carries actionable detail without dumping `[object Object]`.
 *
 * `console.error` carries error severity in Workers Logs; `console.warn`
 * is warning severity; `console.log` is info. Pick the right level so
 * the dashboard's severity filter does the obvious thing.
 */

type Fields = Record<string, unknown>;

function stringify(level: string, tag: string, msg: string, fields?: Fields): string {
  return JSON.stringify({ level, tag, msg, ...fields });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorFields(err: unknown, extra?: Fields): Fields {
  const base: Fields =
    err instanceof Error
      ? { error: err.message, stack: err.stack }
      : { error: String(err) };
  return extra ? { ...base, ...extra } : base;
}

export const log = {
  info(tag: string, msg: string, fields?: Fields): void {
    console.log(stringify("info", tag, msg, fields));
  },
  warn(tag: string, msg: string, fields?: Fields): void {
    console.warn(stringify("warn", tag, msg, fields));
  },
  critical(tag: string, msg: string, fields?: Fields): void {
    console.error(stringify("critical", tag, msg, fields));
  },
  error(tag: string, msg: string, err: unknown, fields?: Fields): void {
    console.error(stringify("error", tag, msg, errorFields(err, fields)));
  },
};
