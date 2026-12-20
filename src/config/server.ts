import { parse } from "npm:smol-toml@1.9.1";
import type { resolve } from "./deploy.ts";
import { databaseConfig } from "./database.ts";
import { validator } from "./validate.ts";

const { fail, table, positive, choice } = validator("server.toml");

async function load(file: string) {
  const url = new URL("../server/config/" + file, import.meta.url);
  const text = await Deno.readTextFile(url);
  try {
    return parse(text);
  } catch (error) {
    throw new Error(file + ": " + error);
  }
}

export async function resolveServer(
  deploy: ReturnType<typeof resolve>,
  name: "dev" | "prod",
) {
  const db = databaseConfig(await load("database.toml"), name);
  const root = table(await load("server.toml"), "root", [
    "server",
    "worker",
    "services",
    "dev",
    "prod",
  ]);
  const limits = table(root.server, "server", [
    "max_body_bytes",
    "operation_timeout_seconds",
    "shutdown_timeout_seconds",
  ]);
  const jobs = table(root.worker, "worker", ["capacity", "retained_jobs"]);
  const worker = {
    capacity: positive(jobs, "capacity"),
    retained_jobs: positive(jobs, "retained_jobs"),
  };
  if (worker.retained_jobs < worker.capacity) {
    return fail("worker.retained_jobs must cover capacity");
  }
  const services = table(root.services, "services", ["notify", "report"]);
  const notify = table(services.notify, "services.notify", [
    "enabled",
    "provider",
    "webhook_url",
  ]);
  const report = table(services.report, "services.report", ["enabled"]);
  if (
    typeof notify.enabled !== "boolean" || typeof report.enabled !== "boolean"
  ) return fail("service enabled flags must be booleans");
  const provider = choice(notify, "provider", ["file", "webhook"]);
  const webhook_url = notify.webhook_url;
  if (typeof webhook_url !== "string") {
    return fail("expected services.notify.webhook_url");
  }
  if (provider === "webhook") {
    const url = URL.parse(webhook_url);
    if (
      !url ||
      !(name === "prod" ? ["https:"] : ["https:", "http:"]).includes(
        url.protocol,
      )
    ) return fail("invalid webhook_url for " + name);
  }
  function policy(key: string) {
    const row = table(root[key], key, ["log_format", "restart_policy"]);
    return {
      log_format: choice(row, "log_format", ["pretty", "json"]),
      restart_policy: choice(row, "restart_policy", [
        "no",
        "always",
        "on-failure",
        "unless-stopped",
      ]),
    };
  }
  return {
    ...deploy,
    profile: {
      name,
      ...{ dev: policy("dev"), prod: policy("prod") }[name],
      ...db.profile,
    },
    database: { ...deploy.database, ...db.database },
    server: {
      ...deploy.server,
      http_bind: "0.0.0.0:8080",
      grpc_bind: "0.0.0.0:50051",
      artifacts_dir: "/artifacts",
      max_body_bytes: positive(limits, "max_body_bytes"),
      operation_timeout_seconds: positive(limits, "operation_timeout_seconds"),
      shutdown_timeout_seconds: positive(limits, "shutdown_timeout_seconds"),
    },
    worker,
    auth: { token_env: "GWA_API_TOKEN" },
    services: {
      notify: { enabled: notify.enabled, provider, webhook_url },
      report: { enabled: report.enabled },
    },
  };
}
