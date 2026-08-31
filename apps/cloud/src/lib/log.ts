type Fields = Record<string, unknown>;

function stringify(
  level: string,
  tag: string,
  msg: string,
  fields?: Fields,
): string {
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
