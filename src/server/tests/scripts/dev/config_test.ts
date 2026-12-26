import { assert, equal } from "../../helpers/assert.ts";
import { just, setting, template } from "../../helpers/template.ts";

Deno.test("configuration projects credentials privately and observation does not rewrite it", async () => {
  const dir = await template("config");
  try {
    const env = { GWA_PROJECT: "gwa-test-config" };
    const result = await just(dir, ["_environment", "dev"], env);
    assert(result.success, result.stderr);
    const configPath = `${dir}/server/.state/gwa-test-config.toml`;
    const statePath = `${dir}/server/.state/gwa-test-config.json`;
    const before = (await Deno.stat(statePath)).mtime!.getTime();
    const config = await Deno.readTextFile(configPath);
    assert(!config.includes("gwa-development-token"));
    assert(!config.includes("gwa-development-password"));
    assert(!config.includes("data_policy"));
    const state = JSON.parse(await Deno.readTextFile(statePath));
    equal(state.env.GWA_API_TOKEN, "gwa-development-token");
    equal(state.config.profile.data_policy, "upgrade");
    if (Deno.build.os !== "windows") {
      equal((await Deno.stat(statePath)).mode! & 0o777, 0o600);
      equal((await Deno.stat(configPath)).mode! & 0o777, 0o644);
    }
    const observed = await just(dir, ["_state", "dev"], env);
    assert(observed.success, observed.stderr);
    equal((await Deno.stat(statePath)).mtime!.getTime(), before);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("configuration rejects port collisions, unsafe projects and implicit production credentials", async () => {
  const dir = await template("guards");
  try {
    for (
      const env of [
        {
          GWA_PROJECT: "gwa-test-ports",
          GWA_HTTP_PORT: "8000",
          GWA_DB_PORT: "8000",
        },
        { GWA_PROJECT: "other-project" },
        { GWA_PROJECT: "gwa-prod" },
      ] as Record<string, string>[]
    ) {
      assert(!(await just(dir, ["_environment", "dev"], env)).success);
    }
    assert(
      !(await just(dir, ["_environment", "prod"], {
        GWA_PROJECT: "gwa-prod",
        GWA_API_TOKEN: "",
        GWA_DB_PASSWORD: "",
      })).success,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("standalone server derives both profiles and isolates two products from the manifest", async () => {
  const dir = await template("deploy");
  try {
    const prod = {
      GWA_API_TOKEN: "explicit-test-production-token-123",
      GWA_DB_PASSWORD: "explicit-test-production-password-123",
    };
    for (
      const [table, key, value] of [
        ["", "domain", '"example.com"'],
        ["database", "name", '"sales"'],
        ["database", "version", '"3.2.1"'],
        ["database", "signup_fields", '["name"]'],
        ["dev", "seed", '"test"'],
        ["services.notify", "enabled", "false"],
        ["worker", "capacity", "2"],
      ]
    ) await setting(dir, table, key, value);
    for (const [host, offset] of [["shop-one", 0], ["shop-two", 100]] as const) {
      await setting(dir, "", "host", `"${host}"`);
      await setting(dir, "dev", "http", String(9090 + offset));
      await setting(dir, "prod", "http", String(8180 + offset));
      for (const profile of ["dev", "prod"]) {
        const result = await just(dir, ["_environment", profile], profile === "prod" ? prod : {});
        assert(result.success, result.stderr);
        const project = `${host}-${profile}`;
        const path = `${dir}/server/.state/${project}.json`;
        const { config, env } = JSON.parse(await Deno.readTextFile(path));
        const port = (profile === "prod" ? 8180 : 9090) + offset;
        equal(env.GWA_HTTP_PORT, String(port));
        equal(env.GWA_DB_NS, host.replace("-", "_"));
        equal(env.GWA_DB_NAME, "sales");
        equal(env.GWA_DB_PATH, "surrealkv:/data/gwa");
        equal(env.GWA_DB_VERSION, "3.2.1");
        equal(config.worker.capacity, 2);
        equal(config.database.signup_fields, ["name"]);
        equal(config.profile.log_format, profile === "prod" ? "json" : "pretty");
        equal(config.profile.seed, profile === "prod" ? "" : "test");
        equal(env.GWA_RESTART_POLICY, profile === "prod" ? "unless-stopped" : "no");
        equal(env.GWA_IMAGE_PREFIX, host);
        equal(env.GWA_DB_VOLUME, project + "-database");
        equal(env.GWA_NETWORK, project + "-network");
        equal(env.GWA_ARTIFACT_VOLUME, project + "-artifacts");
        const runtimeToml = await Deno.readTextFile(`${dir}/server/.state/${project}.toml`);
        assert(runtimeToml.includes(`url = "http://${project}-db:8000"`));
        assert(!runtimeToml.includes("explicit-test-production-password-123"));
        equal(config.services.notify.enabled, false);
        equal(config.services.report.enabled, true);
        const origin = profile === "prod"
          ? `https://${host}.example.com`
          : `http://127.0.0.1:${port}`;
        equal(config.server.public_origin, origin);
        equal(config.server.cors_origins, profile === "prod" ? [origin] : []);
      }
    }
    for (
      const override of [{ GWA_HOST: "192.168.1.20" }, { GWA_PROJECT: "gwa-prod" }, {
        GWA_HTTP_PORT: "8080",
      }] as Record<string, string>[]
    ) {
      assert(!(await just(dir, ["_environment", "prod"], { ...prod, ...override })).success);
    }
    await setting(dir, "dev", "grpc", "8000");
    for (const profile of ["dev", "prod"]) {
      const result = await just(dir, ["_environment", profile], prod);
      assert(!result.success && result.stderr.includes("already used"), result.stderr);
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("invalid policy cannot replace a snapshot or block reading it", async () => {
  const dir = await template("policy");
  try {
    const env = { GWA_PROJECT: "gwa-test-policy" };
    const prepare = () => just(dir, ["_environment", "dev"], env);
    const initial = await prepare();
    assert(initial.success, initial.stderr);
    const snapshot = dir + "/server/.state/gwa-test-policy.json";
    const before = await Deno.readTextFile(snapshot);
    const path = dir + "/server/server.toml";
    for (
      const [table, key, invalid] of [
        ["database", "readiness_timeout_seconds", "0"],
        ["database", "name", '"bad-name"'],
        ["database", "definition_order", '["tables", "tables"]'],
        ["database", "version", '"latest"'],
        ["dev", "seed", '"../escape"'],
        ["dev", "data_policy", '"other"'],
        ["dev", "restart_policy", '"other"'],
      ]
    ) {
      const source = await Deno.readTextFile(path);
      await setting(dir, table, key, invalid);
      const result = await prepare();
      assert(!result.success && result.stderr.includes("server.toml: "), result.stderr);
      const observed = await just(dir, ["_state", "dev"], env);
      assert(observed.success, observed.stderr);
      equal(await Deno.readTextFile(snapshot), before);
      await Deno.writeTextFile(path, source);
    }
    const source = await Deno.readTextFile(path);
    await Deno.writeTextFile(path, source + "\n[databse]\n");
    const result = await prepare();
    assert(!result.success && result.stderr.includes("unknown key databse"), result.stderr);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
