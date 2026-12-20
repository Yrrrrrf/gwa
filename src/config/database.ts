import { validator } from "./validate.ts";
const { fail, table, positive, choice } = validator("database.toml");

export function databaseConfig(input: unknown, profile: "dev" | "prod") {
  const root = table(input, "root", [
    "database",
    "schema",
    "readiness",
    "dev",
    "prod",
  ]);
  const db = table(root.database, "database", ["name", "engine", "version"]);
  if (
    typeof db.name !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(db.name)
  ) return fail("invalid database.name");
  if (typeof db.version !== "string" || !/^\d+\.\d+\.\d+$/.test(db.version)) {
    return fail("expected database.version as major.minor.patch");
  }
  const engine = choice(db, "engine", ["surrealkv", "rocksdb"]);
  const { definition_order } = table(root.schema, "schema", [
    "definition_order",
  ]);
  if (
    !Array.isArray(definition_order) || !definition_order.length ||
    definition_order.some((v) =>
      typeof v !== "string" || !/^[a-z][a-z0-9_-]*$/.test(v)
    ) || new Set(definition_order).size !== definition_order.length
  ) return fail("schema.definition_order requires unique directory names");
  const ready = table(root.readiness, "readiness", [
    "timeout_seconds",
    "delay_ms",
  ]);
  function policy(name: string) {
    const row = table(root[name], name, ["seed", "data_policy"]);
    if (typeof row.seed !== "string" || !/^[a-zA-Z0-9_-]*$/.test(row.seed)) {
      return fail("invalid " + name + ".seed");
    }
    return {
      seed: row.seed,
      data_policy: row.data_policy === undefined
        ? "upgrade"
        : choice(row, "data_policy", ["upgrade", "reset"]),
    };
  }
  return {
    profile: { dev: policy("dev"), prod: policy("prod") }[profile],
    database: {
      database: db.name,
      version: db.version,
      definition_order,
      readiness_timeout_seconds: positive(ready, "timeout_seconds"),
      readiness_delay_ms: positive(ready, "delay_ms"),
      // The volume is project-specific. Preserve the existing path inside it.
      path: engine + ":/data/gwa",
      bind: "0.0.0.0:8000",
      user: "root",
      password_env: "GWA_DB_PASSWORD",
    },
  };
}
