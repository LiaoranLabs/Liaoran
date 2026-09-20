// Only the initial schema can be adopted without replaying SQL. Future migrations
// may change data without changing the schema; never infer that they were applied.

function normalizeSql(value, table) {
  if (value == null) return null;
  return String(value).replace(/'(?:[^']|'')*'|[^']+/g, (part) =>
    part.startsWith("'")
      ? part
      : part
          .replaceAll('"', "")
          .replaceAll(`${table}.`, "")
          .replace(/::(?:text|integer|bigint|double precision|boolean)\b/gi, "")
          .replace(/\bAS\s+current_setting\b/gi, "")
          .replace(/[()\s]/g, "")
          .toLowerCase(),
  );
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identifier = (name) => Buffer.from(name).subarray(0, 63).toString();

function matchesTable(actual, expected) {
  const columns = Object.values(expected.columns);
  if (
    actual.columns.length !== columns.length ||
    actual.rls !== expected.isRLSEnabled
  )
    return false;
  if (expected.isRLSEnabled && !actual.forced) return false;
  for (const column of columns) {
    const found = actual.columns.find((c) => c.name === column.name);
    if (
      !found ||
      found.type !== column.type ||
      found.notNull !== column.notNull ||
      found.identity !==
        (column.identity?.type === "always"
          ? "a"
          : column.identity
            ? "d"
            : "") ||
      normalizeSql(found.default, expected.name) !==
        normalizeSql(column.default, expected.name)
    )
      return false;
  }
  const constraints = [
    ...Object.values(expected.compositePrimaryKeys).map((c) => [
      identifier(c.name),
      "p",
    ]),
    ...Object.values(expected.foreignKeys).map((c) => [
      identifier(c.name),
      "f",
    ]),
    ...Object.values(expected.uniqueConstraints).map((c) => [
      identifier(c.name),
      "u",
    ]),
    ...Object.values(expected.checkConstraints).map((c) => [
      identifier(c.name),
      "c",
    ]),
  ];
  if (columns.some((c) => c.primaryKey))
    constraints.push([identifier(`${expected.name}_pkey`), "p"]);
  if (
    !equal(
      actual.constraints
        .filter((c) => c.valid)
        .map((c) => [c.name, c.type])
        .sort(),
      constraints.sort(),
    ) ||
    actual.constraints.some((c) => !c.valid)
  )
    return false;
  const indexes = Object.values(expected.indexes);
  if (actual.indexes.length !== indexes.length) return false;
  for (const index of indexes) {
    const found = actual.indexes.find((i) => i.name === identifier(index.name));
    if (
      !found ||
      !found.valid ||
      found.unique !== index.isUnique ||
      found.method !== index.method ||
      !equal(
        found.columns.map((c) => normalizeSql(c, expected.name)),
        index.columns.map((c) => normalizeSql(c.expression, expected.name)),
      ) ||
      normalizeSql(found.where, expected.name) !==
        normalizeSql(index.where, expected.name)
    )
      return false;
  }
  const policies = Object.values(expected.policies);
  if (actual.policies.length !== policies.length) return false;
  for (const policy of policies) {
    const found = actual.policies.find((p) => p.name === policy.name);
    if (
      !found ||
      found.command !== policy.for ||
      found.permissive !== policy.as ||
      !equal([...found.roles].sort(), [...policy.to].sort()) ||
      normalizeSql(found.using, expected.name) !==
        normalizeSql(policy.using, expected.name) ||
      normalizeSql(found.check, expected.name) !==
        normalizeSql(policy.withCheck, expected.name)
    )
      return false;
  }
  const permissions =
    expected.name === "ai_models"
      ? [true, true, false, false]
      : [true, true, true, true];
  return equal(actual.permissions, permissions);
}

export async function detectBaselineVersion(
  client,
  migrations,
  readSnapshot,
  baselineTag = "0000_init",
) {
  const { rows: tables } = await client.query(`
    SELECT c.oid, c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname`);
  if (!tables.length) return 0;
  const {
    rows: [role],
  } = await client.query(
    "SELECT rolsuper, rolbypassrls, rolcanlogin, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'liaoran_app'",
  );
  if (!role || Object.values(role).some(Boolean))
    throw new Error(
      "Untracked database has no valid liaoran_app role; no migrations were marked or applied",
    );
  for (const table of tables) {
    const { rows: columns } = await client.query(
      `
      SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
        a.attnotnull AS "notNull", a.attidentity AS identity, pg_get_expr(d.adbin, d.adrelid) AS default
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      [table.oid],
    );
    const { rows: constraints } = await client.query(
      "SELECT conname AS name, contype AS type, convalidated AS valid FROM pg_constraint WHERE conrelid = $1 AND contype IN ('p', 'f', 'u', 'c')",
      [table.oid],
    );
    const { rows: indexes } = await client.query(
      `
      SELECT c.relname AS name, i.indisvalid AS valid, i.indisunique AS unique, am.amname AS method,
        pg_get_expr(i.indpred, i.indrelid) AS "where",
        ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(1, i.indnkeyatts) k) AS columns
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am am ON am.oid = c.relam
      WHERE i.indrelid = $1 AND NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = i.indexrelid)`,
      [table.oid],
    );
    const { rows: policies } = await client.query(
      `SELECT policyname AS name, permissive, cmd AS command, roles::text[] AS roles,
      qual AS using, with_check AS check FROM pg_policies WHERE schemaname = 'public' AND tablename = $1`,
      [table.name],
    );
    const {
      rows: [acl],
    } = await client.query(
      `SELECT ARRAY[
      has_table_privilege('liaoran_app', $1::oid, 'SELECT'), has_table_privilege('liaoran_app', $1::oid, 'INSERT'),
      has_table_privilege('liaoran_app', $1::oid, 'UPDATE'), has_table_privilege('liaoran_app', $1::oid, 'DELETE')] AS permissions`,
      [table.oid],
    );
    Object.assign(table, {
      columns,
      constraints,
      indexes,
      policies,
      permissions: acl.permissions,
    });
  }
  for (let index = migrations.length - 1; index >= 0; index--) {
    if (migrations[index].tag !== baselineTag) continue;
    const snapshot = await readSnapshot(migrations[index]);
    const expected = Object.values(snapshot.tables);
    if (
      tables.length === expected.length &&
      expected.every((table) => {
        const actual = tables.find((t) => t.name === table.name);
        return actual && matchesTable(actual, table);
      })
    )
      return index + 1;
  }
  throw new Error(
    `Database does not match the complete ${baselineTag} schema; no migrations were marked or applied`,
  );
}
