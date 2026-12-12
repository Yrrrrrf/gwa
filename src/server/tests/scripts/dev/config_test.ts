import { assert, equal } from "../../helpers/assert.ts";
import { just, template } from "../../helpers/template.ts";

const readRuntime = async (path: string) => JSON.parse(await Deno.readTextFile(path)).config;

Deno.test("configuration projects credentials privately and observation does not rewrite it", async () => {
  const dir = await template("config");
  try {
    const env = { GWA_PROJECT: "gwa-test-config" };
    const result = await just(dir, ["_environment", "dev"], env);
    assert(result.success, result.stderr);
    const configPath = `${dir}/.state/gwa-test-config.toml`;
    const statePath = `${dir}/.state/gwa-test-config.json`;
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

// A fork changes only deploy.toml: the runtime config follows it (reserved example.com domain).
const DEPLOY = `domain = "example.com"
host = "shop"
api = "http://127.0.0.1:9090"
[apps]
web = 5173
admin = 5174
`;

Deno.test("configuration derives the public origin and CORS from deploy.toml", async () => {
  const dir = await template("deploy");
  try {
    const deploy = `${dir}/deploy.toml`;
    await Deno.writeTextFile(deploy, DEPLOY);
    const prod = {
      GWA_PROJECT: "gwa-prod",
      GWA_API_TOKEN: "explicit-test-production-token-123",
      GWA_DB_PASSWORD: "explicit-test-production-password-123",
      GWA_DEPLOY: deploy,
    };
    const built = await just(dir, ["_environment", "prod"], prod);
    assert(built.success, built.stderr);
    const server = (await readRuntime(`${dir}/.state/gwa-prod.json`)).server;
    // One origin for every app and the API (at /api via the client's serve.ts): CORS is just that origin.
    equal(server.public_origin, "https://shop.example.com");
    equal(server.cors_origins, ["https://shop.example.com"]);

    // Dev: the server's own address, on loopback or a private network address; public hosts are refused.
    const dev = { GWA_PROJECT: "gwa-test-deploy", GWA_DEPLOY: deploy, GWA_HTTP_PORT: "8181" };
    assert((await just(dir, ["_environment", "dev"], dev)).success);
    const local = (await readRuntime(`${dir}/.state/gwa-test-deploy.json`)).server;
    equal(local.public_origin, "http://127.0.0.1:8181");
    equal(local.cors_origins, []);
    const lan = { ...dev, GWA_HOST: "192.168.1.20" };
    assert((await just(dir, ["_environment", "dev"], lan)).success);
    equal(
      (await readRuntime(`${dir}/.state/gwa-test-deploy.json`)).server.public_origin,
      "http://192.168.1.20:8181",
    );
    assert(!(await just(dir, ["_environment", "dev"], { ...dev, GWA_HOST: "8.8.8.8" })).success);
    assert(
      !(await just(dir, ["_environment", "prod"], { ...prod, GWA_HOST: "192.168.1.20" })).success,
    );

    // The same mistakes the client's config/deploy.ts rejects, rejected here too.
    for (
      const [broken, why] of [
        [DEPLOY.replace('"example.com"', '"localhost"'), "domain must be a domain name"],
        [DEPLOY.replace('host = "shop"', 'host = "Shop Front"'), "host must be a subdomain label"],
        [DEPLOY.replace(/web = 5173\nadmin = 5174\n/, ""), "[apps] must map"],
        [DEPLOY.replace("admin = 5174", "Admin = 5174"), "[apps] must map"],
        [DEPLOY.replace("admin = 5174", 'admin = "5174"'), "[apps] must map"],
        [DEPLOY.replace("admin = 5174", "admin = 70000"), "[apps] must map"],
        [DEPLOY.replace("admin = 5174", "api = 5174"), "reserved"],
        // the older layouts: a list of names, and [api] host with [apps] subdomains
        [DEPLOY.replace(/\[apps\][\s\S]*/, 'apps = ["web", "admin"]\n'), "[apps] must map"],
        [
          'domain = "example.com"\n[api]\nhost = "shop-api"\n[apps]\nweb = "shop"\n',
          "host must be",
        ],
      ] as const
    ) {
      await Deno.writeTextFile(deploy, broken);
      for (const profile of ["dev", "prod"]) {
        const result = await just(dir, ["_environment", profile], profile === "dev" ? dev : prod);
        assert(!result.success, `${profile} accepted: ${why}`);
        assert(result.stderr.includes(why), `${profile}: expected "${why}" in ${result.stderr}`);
      }
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Both sides agree: the client (Vite in dev, serve.ts in production) sends /api to deploy.toml api,
// which by default is this server's own default HTTP port (config/server.toml http_bind).
Deno.test("the client's default api is this server's default HTTP port", async () => {
  const read = async (file: string) => {
    const out = await new Deno.Command("nu", {
      args: ["--no-config-file", "-c", `open '${file}' | to json`],
    }).output();
    assert(out.success, new TextDecoder().decode(out.stderr));
    return JSON.parse(new TextDecoder().decode(out.stdout));
  };
  const root = new URL("../../../", import.meta.url).pathname;
  const deploy = await read(`${root}../client/web/src/deploy.toml`);
  const server = await read(`${root}config/server.toml`);
  const api = new URL(deploy.api);
  equal(api.hostname, "127.0.0.1");
  equal(api.port, server.server.http_bind.split(":").pop());
});
