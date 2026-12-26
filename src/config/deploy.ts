// The rules of the three manifests, shared by Vite, preview, server orchestration and the Pi export:
// deploy.toml (what client and server share), client/deploy.toml and server/server.toml.
// Only what the tooling itself uses is checked here; the Rust engine validates its own tables.
export const API_PREFIX = "/api";
export const SHARED_FILE = new URL("../deploy.toml", import.meta.url);
export const CLIENT_FILE = new URL("../client/deploy.toml", import.meta.url);
export const SERVER_FILE = new URL("../server/server.toml", import.meta.url);

type Table = Record<string, unknown>;
type Profile = "dev" | "prod";
type Ports = { http: number; grpc: number; db: number };
export interface App {
  readonly name: string;
  readonly port: number;
}
export interface Shared {
  host: string;
  domain: string;
  dev: Ports & { bind?: string };
  prod: Ports;
}
export interface Deploy extends Shared {
  apps: App[];
}

const LOOPBACK = "127.0.0.1";
const LABEL = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$|^[a-z]$/;
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** Errors name the file to edit. */
function checker(file: string) {
  function fail(message: string): never {
    throw new Error(`${file}: ${message}`);
  }
  function table(value: unknown, name: string, keys?: string[]): Table {
    if (
      !value || typeof value !== "object" || Array.isArray(value) ||
      value instanceof Date
    ) fail(`${name} must be a table`);
    for (const key of Object.keys(value)) {
      if (keys && !keys.includes(key)) fail(`unknown key ${key} in ${name}`);
    }
    return value as Table;
  }
  /** Checks one port and that nothing in `taken` uses it. */
  function port(value: unknown, name: string, taken: Map<number, string>) {
    if (
      typeof value !== "number" || !Number.isInteger(value) || value < 1 ||
      value > 65535
    ) fail(`${name} must be a port (1-65535)`);
    if (taken.has(value)) {
      fail(`${name}: port ${value} is already used by ${taken.get(value)}`);
    }
    taken.set(value, name);
    return value;
  }
  return { fail, table, port };
}

export const publicOrigin = (d: Shared) => `https://${d.host}.${d.domain}`;
export const upstream = (ports: Shared["dev"]) =>
  `http://${ports.bind ?? LOOPBACK}:${ports.http}`;

/** deploy.toml: product identity and published ports. */
export function validateShared(input: unknown): Shared {
  const { fail, table, port } = checker("deploy.toml");
  const raw = table(input, "root", ["host", "domain", "dev", "prod"]);
  const { host, domain } = raw;
  if (typeof host !== "string" || !LABEL.test(host)) {
    return fail(
      "host must be a lowercase product label starting with a letter",
    );
  }
  if (
    typeof domain !== "string" || !DOMAIN.test(domain) ||
    host.length + domain.length > 252
  ) return fail("domain must be a domain name");

  function ports(profile: Profile): Ports {
    const p = table(raw[profile], profile, [
      "http",
      "grpc",
      "db",
      ...(profile === "dev" ? ["bind"] : []),
    ]);
    const taken = new Map<number, string>(); // per profile: they may be different machines
    return {
      http: port(p.http, `${profile}.http`, taken),
      grpc: port(p.grpc, `${profile}.grpc`, taken),
      db: port(p.db, `${profile}.db`, taken),
    };
  }

  const dev: Shared["dev"] = ports("dev");
  const { bind } = raw.dev as Table;
  if (bind !== undefined) {
    if (
      typeof bind !== "string" || (bind !== LOOPBACK &&
        (!/^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(bind) ||
          bind.split(".").some((o) =>
            String(Number(o)) !== o || Number(o) > 255
          )))
    ) return fail("dev.bind must be loopback or a private IPv4 address");
    dev.bind = bind;
  }
  return { host, domain, dev, prod: ports("prod") };
}

/** client/deploy.toml on top of the shared manifest: dev ports share one machine with the server's. */
export function validateClient(shared: Shared, input: unknown): Deploy {
  const { fail, table, port } = checker("client/deploy.toml");
  const raw = table(input, "root", ["apps"]);
  const { http, grpc, db } = shared.dev;
  const taken = new Map([
    [http, "dev.http"],
    [grpc, "dev.grpc"],
    [db, "dev.db"],
  ]);
  const apps = Object.entries(table(raw.apps, "[apps]")).map(
    ([name, value]) => {
      if (!LABEL.test(name)) {
        fail(`apps: "${name}" must be a lowercase name starting with a letter`);
      }
      if (`/${name}` === API_PREFIX) {
        fail(`apps: "${name}" is reserved for the server`);
      }
      return { name, port: port(value, `apps.${name}`, taken) };
    },
  );
  if (!apps.length) fail("[apps] must list at least one app");
  return { ...shared, apps };
}

export const projectName = (d: Shared, profile: Profile) =>
  `${d.host}-${profile}`;

/** Everything the server recipes need for one profile. Engine tables pass through untouched. */
export function resolveServer(d: Shared, input: unknown, name: Profile) {
  const { fail, table } = checker("server.toml");
  const raw = table(input, "root", [
    "dev",
    "prod",
    "database",
    "server",
    "worker",
    "services",
  ]);
  const db = table(raw.database, "database", [
    "name",
    "version",
    "engine",
    "access",
    "signup_fields",
    "definition_order",
    "readiness_timeout_seconds",
    "readiness_delay_ms",
  ]);
  const positive = (key: string) => {
    const value = db[key];
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0
      ? value
      : fail(`database.${key} must be a positive integer`);
  };
  if (typeof db.name !== "string" || !IDENTIFIER.test(db.name)) {
    fail("invalid database.name");
  }
  if (typeof db.version !== "string" || !/^\d+\.\d+\.\d+$/.test(db.version)) {
    fail("database.version must be major.minor.patch");
  }
  if (!["surrealkv", "rocksdb"].includes(db.engine as string)) {
    fail("database.engine must be one of surrealkv, rocksdb");
  }
  const order = db.definition_order;
  if (
    !Array.isArray(order) || !order.length ||
    order.some((v) => typeof v !== "string" || !/^[a-z][a-z0-9_-]*$/.test(v)) ||
    new Set(order).size !== order.length
  ) fail("database.definition_order must list unique folder names");

  const row = table(raw[name], name, [
    "log_format",
    "restart_policy",
    "seed",
    "data_policy",
  ]);
  const choice = (key: string, options: string[]) => {
    const value = row[key];
    return typeof value === "string" && options.includes(value)
      ? value
      : fail(`${name}.${key} must be one of ${options.join(", ")}`);
  };
  if (typeof row.seed !== "string" || !/^[a-zA-Z0-9_-]*$/.test(row.seed)) {
    fail(`${name}.seed must name a file in db/seeds, or be empty`);
  }

  const origin = name === "prod" ? publicOrigin(d) : upstream(d.dev);
  return {
    host: d.host,
    project: projectName(d, name),
    ports: d[name],
    bind: name === "dev" ? d.dev.bind ?? LOOPBACK : LOOPBACK,
    profile: {
      name,
      log_format: row.log_format,
      restart_policy: choice("restart_policy", [
        "no",
        "always",
        "on-failure",
        "unless-stopped",
      ]),
      seed: row.seed,
      data_policy: choice("data_policy", ["upgrade", "reset"]),
    },
    database: {
      namespace: d.host.replaceAll("-", "_"),
      database: db.name,
      version: db.version,
      access: db.access,
      signup_fields: db.signup_fields,
      definition_order: order as string[],
      readiness_timeout_seconds: positive("readiness_timeout_seconds"),
      readiness_delay_ms: positive("readiness_delay_ms"),
      bind: "0.0.0.0:8000",
      path: `${db.engine}:/data/gwa`,
      user: "root",
      password_env: "GWA_DB_PASSWORD",
    },
    server: {
      ...table(raw.server, "server"),
      public_origin: origin,
      cors_origins: name === "prod" ? [origin] : [],
      http_bind: "0.0.0.0:8080",
      grpc_bind: "0.0.0.0:50051",
      artifacts_dir: "/artifacts",
    },
    worker: table(raw.worker, "worker"),
    services: table(raw.services, "services"),
    auth: { token_env: "GWA_API_TOKEN" },
  };
}
