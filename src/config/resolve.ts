import { parse } from "npm:smol-toml@1.9.1";
import {
  API_PREFIX,
  DEPLOY_FILE,
  publicOrigin,
  resolve,
  validateDeploy,
} from "./deploy.ts";

const [action, name, requested] = Deno.args;
const raw = parse(await Deno.readTextFile(DEPLOY_FILE));
const d = validateDeploy(raw);
if (action === "project" && (name === "dev" || name === "prod")) {
  // Status and teardown must still work while server settings are being edited.
  console.log(JSON.stringify({ project: resolve(d, name).project }));
} else if (action === "dev" || action === "prod") {
  const { resolveServer } = await import("./server.ts");
  console.log(JSON.stringify(await resolveServer(resolve(d, action), action)));
} else if (action === "apps") {
  console.log(JSON.stringify(d.apps.map((app) => app.name)));
} else if (action === "new-app") {
  if (!name || d.apps.some((a) => a.name === name)) {
    throw new Error("Missing or duplicate app name");
  }
  const ports = d.apps.map((a) => a.port);
  let port = requested ? Number(requested) : Math.max(...ports) + 1;
  if (!requested) {
    const used = new Set(Object.values(d.dev));
    while (used.has(port)) port++;
  }
  validateDeploy({ ...raw, apps: { ...raw.apps as object, [name]: port } });
  console.log(port);
} else if (action === "pi") {
  console.log(JSON.stringify(
    {
      name: d.host,
      host: new URL(publicOrigin(d)).host,
      surfaces: d.apps.map((a) => a.name),
      apiPrefix: API_PREFIX,
      httpPort: d.prod.http,
      grpcPort: d.prod.grpc,
      dbPort: d.prod.db,
    },
    null,
    2,
  ));
} else throw new Error("expected dev, prod, project, apps, new-app or pi");
