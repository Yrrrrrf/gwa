// Command line over deploy.ts: what Just recipes and the `gwa` CLI call.
import { parse } from "npm:smol-toml@1.9.1";
import {
  API_PREFIX,
  CLIENT_FILE,
  projectName,
  publicOrigin,
  resolveServer,
  SERVER_FILE,
  SHARED_FILE,
  validateClient,
  validateShared,
} from "./deploy.ts";

const [action, name, requested] = Deno.args;
const read = async (file: URL) => parse(await Deno.readTextFile(file));
const shared = validateShared(await read(SHARED_FILE));
// Read only when asked for: the server runs without the client's file, and the other way around.
const client = async () => validateClient(shared, await read(CLIENT_FILE));
const print = (value: unknown) => console.log(JSON.stringify(value));

if (action === "project" && (name === "dev" || name === "prod")) {
  // Status and teardown must still work while server settings are being edited.
  print({ project: projectName(shared, name) });
} else if (action === "dev" || action === "prod") {
  print(resolveServer(shared, await read(SERVER_FILE), action));
} else if (action === "apps") {
  print((await client()).apps.map((app) => app.name));
} else if (action === "new-app") {
  const d = await client();
  if (!name || d.apps.some((a) => a.name === name)) {
    throw new Error("Missing or duplicate app name");
  }
  let port = requested
    ? Number(requested)
    : Math.max(...d.apps.map((a) => a.port)) + 1;
  if (!requested) {
    const used = new Set<unknown>(Object.values(d.dev));
    while (used.has(port)) port++;
  }
  const apps = Object.fromEntries(d.apps.map((a) => [a.name, a.port]));
  validateClient(shared, { apps: { ...apps, [name]: port } });
  console.log(port);
} else if (action === "pi") {
  const d = await client();
  const pi = {
    name: d.host,
    host: new URL(publicOrigin(d)).host,
    surfaces: d.apps.map((a) => a.name),
    apiPrefix: API_PREFIX,
    httpPort: d.prod.http,
    grpcPort: d.prod.grpc,
    dbPort: d.prod.db,
  };
  console.log(JSON.stringify(pi, null, 2));
} else throw new Error("expected dev, prod, project, apps, new-app or pi");
