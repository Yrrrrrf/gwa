// Shared by Vite, preview, server orchestration and the Pi export. No browser secrets.
import { API_PREFIX } from "./paths.ts";
import { validator } from "./validate.ts";
export { API_PREFIX, fail };
export const DEPLOY_FILE = new URL("../deploy.toml", import.meta.url);
export interface App {
  readonly name: string;
  readonly port: number;
}
type Ports = { http: number; grpc: number; db: number };
export interface Deploy {
  host: string;
  domain: string;
  apps: App[];
  dev: Ports & { bind?: string };
  prod: Ports;
}
export const publicOrigin = (d: Deploy) => `https://${d.host}.${d.domain}`;
const LOOPBACK = "127.0.0.1";
export const upstream = (ports: Deploy["dev"]) =>
  `http://${ports.bind ?? LOOPBACK}:${ports.http}`;
const LABEL = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$|^[a-z]$/;
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const { fail: invalid, table } = validator("deploy.toml");
const fail: (message: string) => never = invalid;

export function validateDeploy(input: unknown): Deploy {
  const raw = table(input, "root", [
    "host",
    "domain",
    "apps",
    "dev",
    "prod",
  ]);
  const { host, domain } = raw;
  if (typeof host !== "string" || !LABEL.test(host)) {
    fail("host must be a lowercase product label starting with a letter");
  }
  if (
    typeof domain !== "string" || !DOMAIN.test(domain) ||
    host.length + domain.length > 252
  ) {
    fail("domain must be a domain name");
  }
  const taken = new Map<number, string>();
  function port(value: unknown, name: string): number {
    if (
      typeof value !== "number" || !Number.isInteger(value) || value < 1 ||
      value > 65535
    ) {
      fail(`${name} must be a port (1-65535)`);
    }
    if (taken.has(value)) {
      fail(`${name}: port ${value} is already used by ${taken.get(value)}`);
    }
    taken.set(value, name);
    return value;
  }
  function ports(profile: "dev" | "prod") {
    const keys = ["http", "grpc", "db"];
    if (profile === "dev") keys.push("bind");
    const p = table(raw[profile], profile, keys);
    return {
      http: port(p.http, profile + ".http"),
      grpc: port(p.grpc, profile + ".grpc"),
      db: port(p.db, profile + ".db"),
    };
  }
  const dev: Deploy["dev"] = ports("dev");
  const bind = (raw.dev as Record<string, unknown>).bind;
  if (bind !== undefined) {
    if (
      typeof bind !== "string" || (bind !== LOOPBACK &&
        (!/^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(bind) ||
          bind.split(".").some((o) =>
            String(Number(o)) !== o || Number(o) > 255
          )))
    ) fail("dev.bind must be loopback or a private IPv4 address");
    dev.bind = bind;
  }
  const apps = Object.entries(table(raw.apps, "[apps]")).map(
    ([name, value]) => {
      if (!LABEL.test(name)) {
        fail(`apps: "${name}" must be a lowercase name starting with a letter`);
      }
      if (`/${name}` === API_PREFIX) {
        fail(`apps: "${name}" is reserved for the server`);
      }
      return { name, port: port(value, "apps." + name) };
    },
  );
  if (!apps.length) fail("[apps] must list at least one app");
  taken.clear(); // Different hosts may use the same ports.
  const prod = ports("prod");
  return {
    host,
    domain,
    apps,
    dev,
    prod,
  };
}

export function resolve(d: Deploy, profile: "dev" | "prod") {
  const origin = profile === "prod" ? publicOrigin(d) : upstream(d.dev);
  return {
    project: `${d.host}-${profile}`,
    ports: d[profile],
    bind: profile === "dev" ? d.dev.bind ?? LOOPBACK : LOOPBACK,
    server: {
      public_origin: origin,
      cors_origins: profile === "prod" ? [origin] : [],
    },
    database: { namespace: d.host.replaceAll("-", "_") },
  };
}
