# GWA architecture

A **product** is one installation of GWA. It has a public hostname, one or more
independently built web apps, a Rust engine and a private SurrealDB instance.
[**src/deploy.toml**](src/deploy.toml) holds what the client and the server share:
its name and ports. Each side keeps its own settings:
[**src/client/deploy.toml**](src/client/deploy.toml) lists the web apps and
[**src/server/server.toml**](src/server/server.toml) configures the server.

The current template ships SvelteKit, React and Vue apps. They share an SDK and
reach the engine through `/api`. **The Rust engine connects to private SurrealDB**
over the internal Podman network, proxies record authentication (`/auth/signup`,
`/auth/signin`, `/auth/session`) without exposing SurrealDB `/rpc` publicly, and
probes SurrealDB on `/ready`.

## How a request travels

```mermaid
flowchart LR
    Browser["Web app + SDK"]
    Browser -->|"Development"| Vite["Vite per app"]
    Browser -->|"Local preview"| Preview["Deno preview"]
    Browser -->|"Pi deployment"| Tunnel["Cloudflare Tunnel"]
    Tunnel --> Caddy["Caddy"]
    Caddy -->|"/app-name/"| Static["Static SPA builds"]
    Vite -->|"/api/*"| Dev["Dev engine"]
    Preview -->|"/api/*"| Dev
    Caddy -->|"/api/*"| Prod["Prod engine"]
    Scripts["Server lifecycle scripts"] -->|"Schema, migrations, seeds"| DB["SurrealDB"]
```

The proxies remove `/api` exactly once. For example, a React page calls
`/api/health` on its own origin. The proxy forwards `GET /health` to the engine.
The same rule maps `/api/ws` to `/ws` for WebSocket upgrades. The browser never
needs the engine's private address.

| Environment | React page with the current manifest | HTTP upstream |
| --- | --- | --- |
| Development on g14 | `http://localhost:5174/react/` | `127.0.0.1:8080` |
| Local preview | `http://127.0.0.1:4173/react/` | `127.0.0.1:8080` |
| Configured Pi target | `https://gwa.yrrrrrf.dev/react/` | `127.0.0.1:8380` |

Preview and Pi routing redirect `/` to the first listed app and `/<name>` to
`/<name>/`. The Pi row describes the generated configuration. It does not imply
that the hostname is live.

## Configuration ownership

| Authoritative input | What it controls |
| --- | --- |
| [Shared manifest](src/deploy.toml) | `host`, `domain`, published ports and optional LAN binding |
| [Client manifest](src/client/deploy.toml) | Ordered web apps and their dev ports |
| [Server manifest](src/server/server.toml) | Profiles, database, request limits, workers and services |
| [Translations](src/client/web/src/translations/) | Languages (`project.inlang/settings.json`) and one JSON file of texts per language |
| [Import paths](src/client/web/src/config/tsconfig.json) | `@sdk/*`, `@i18n/*` and `#lib`, for TypeScript and Vite alike |
| [Web app manifests](src/client/web/src/apps/) | Each app's package name, version and dependencies |
| [Runtime environment](src/server/.env.example) | Production API token and database password |
| [Protobuf contracts](src/server/contracts/) | Service messages and the generic gRPC interface |
| [SurrealQL](src/server/db/) | Database baseline, migration history, seed data and lifecycle queries |
| Companion NixOS repository | Machine configuration, tunnel, Caddy, deployment directories and host-wide collision checks |

[Shared validation](src/config/deploy.ts) rejects unknown tables, invalid
names, the reserved app name `api` and conflicting ports. App ports share the
development port space with HTTP, gRPC and SurrealDB. Production ports are
checked separately because the target can be another machine. The `[server]`,
`[worker]` and `[services.*]` tables pass through untouched to the Rust engine,
which [validates them on start](src/server/engine/src/shared/config.rs).

The manifests reach three consumers.

1. **Web builds** use the [web adapter](src/client/web/src/config/deploy.ts) to
   verify each app's directory, package name and logo. Vite injects public app
   metadata and the API prefix into the bundle as `__GWA__`.
2. **Server startup** uses the [Deno resolver](src/config/resolve.ts) and
   [Nushell recipes](src/server/scripts/_shared.just) to combine the manifest
   with runtime credentials. Internal container ports stay fixed when published ports change.
3. **Pi registration** uses `just pi-manifest` to export a nonsecret JSON record
   for NixOS. Regenerate it when the hostname, app list or production ports change.

Keep credentials out of the manifest and browser code. The generated
`src/server/.state/<project>.json` contains credentials and has mode `0600`.
The engine receives a narrower TOML file through a read-only mount. Treat both
files as generated state.

### Identity and isolation

The project name is `<host>-<profile>`. For the current production profile,
Podman uses `gwa-prod-engine`, `gwa-prod-db` and `gwa-prod-network`. Separate
volumes named `gwa-prod-database` and `gwa-prod-artifacts` retain data across
ordinary stops. The database namespace derives from `host` with hyphens replaced
by underscores.

**Stop the old stack before changing `host`.** A rename selects new resources.
It leaves the previous volumes in place and does not copy their contents.
Changing only `domain` preserves storage identity.

Production publishes all three server ports on loopback. Development defaults
to loopback too. Setting `dev.bind` to a private IPv4 address exposes HTTP,
gRPC **and the database** on that interface. Container listener addresses
remain independent of published host ports.

## Web apps and SDK

[The Vite factory](src/client/web/src/config/app.config.ts) sets each app's base
path, strict dev port, proxy, Paraglide i18n compilation, SDK aliases and build
output. SvelteKit also uses that base for its static adapter. Production web
builds land in `src/client/web/build/<name>/<version>/spa/` (while non-prod
`VITE_GWA_ENVIRONMENT=demo|dev` builds land in `.../<env>/spa/` and `GWA_NATIVE=1`
webview builds land in `.../webview/` without clobbering `spa/`) and publish
`version.json`.

| SDK module | Responsibility |
| --- | --- |
| [core](src/client/web/src/sdk/core/) | Read app metadata (`gwa()`): the app itself, its siblings and the API's address |
| [api](src/client/web/src/sdk/api/) | Resolve HTTP and WebSocket endpoints, authenticate records, invoke operations, send RPC messages and construct artifact URLs |
| [state](src/client/web/src/sdk/state/) | Hold client-side state, including the current user and role |
| [ui](src/client/web/src/sdk/ui/) | Shared Svelte components, bridged to React and Vue |

Apps on one origin share browser storage. Group apps with the
same trust requirements and rebuild them together after navigation changes.

With the companion CLI, `gwa new-app notes` copies the Svelte starter and asks
the resolver for the next free dev port. Use `--port` to select one explicitly.
The `--local` option creates an unregistered draft under
`src/client/web/src/drafts/`, outside the build matrix.

## Engine and persistence

[The Rust entry point](src/server/engine/src/main.rs) starts Axum, Tonic and a
bounded worker. HTTP, JSON-RPC, WebSocket and gRPC adapters dispatch through a
shared [context](src/server/engine/src/shared/context.rs) and
[operation registry](src/server/engine/src/service/mod.rs).

| Engine route or operation | Current behavior |
| --- | --- |
| `GET /health` | Reports that the HTTP process is alive |
| `GET /ready` | Reports engine and SurrealDB readiness |
| `POST /auth/signup` and `POST /auth/signin` | Proxy SurrealDB `account` record authentication safely (blocking reserved `ns`/`db`/`ac`/`sc`/`user` keys) and issue verified record JWTs. Ten wrong passwords in 15 minutes close that email with `429` ([limits](src/server/engine/src/shared/attempts.rs)) |
| `GET /auth/session` | Validate a record Bearer token against SurrealDB and return the authenticated `account` record |
| `GET /operations` | Lists enabled operations for an authenticated caller |
| `POST /operations/{service}/{operation}` | Invokes a registered operation with a JSON payload |
| `POST /rpc` and `/ws` | Carry JSON-RPC over HTTP and WebSockets. A batch holds up to 32 requests and shares one deadline. |
| `item.create` and `item.list` | Store and page through (`limit`, `start`) the caller's own items. The machine token names an `owner` and lists every item. |
| `notify.send` | Writes a notification file by default, with an optional webhook provider |
| `report.generate` and `GET /artifacts/{id}` | Generate text or HTML reports and retrieve them as authenticated downloads |
| `system.enqueue` and `system.job` | Queue work and inspect in-memory job state. Jobs disappear on restart. |

The public probes require no credentials. Protected HTTP routes use a shared
bearer token or a record token from `/auth/signin`. Each operation states whether
it accepts records or only the machine token. WebSockets authenticate in the first
message. The browser's role store provides UI state only. Keep the machine token
out of web bundles.

To add a backend capability, define its contract, implement the
[operation trait](src/server/engine/src/service/operation.rs) and register it
once. [The Rust build script](src/server/engine/build.rs) generates protobuf
types. The TypeScript SDK currently exposes generic calls.

### Server lifecycle

[The foreground runner](src/server/scripts/runtime.ts) owns the development
session. [Compose](src/server/compose.yaml) runs the database and engine in
separate Podman pods on a shared, project-specific network.

1. Resolve the project name and acquire its session lock. Check for existing
   containers, write the runtime configuration and build the images.
2. Start SurrealDB and wait for its health check.
3. Initialize an empty database or verify the migration ledger and apply pending
   migrations. Development seeds run on initialization. Production has no seed.
4. Start the engine, wait for readiness and monitor both workloads.
5. On shutdown or if either workload exits or becomes unhealthy, stop both
   workloads and retain the volumes.

The [migration recipes](src/server/scripts/deploy.just) use a database lock,
checksums and transactional migration records. Once a baseline has been
applied, add an incremental migration for schema changes. Editing applied
history causes verification to fail. See the [server guide](src/server/README.md)
for ownership, recovery and reset behavior.

## Running and checking the template

Run commands from the template root. Use separate terminals for each foreground
process. The [Nix development shell](flake.nix) provides the toolchain.

| Command | Purpose |
| --- | --- |
| `just prepare` | Install dependencies, sync SvelteKit and validate the development stack configuration |
| `just server::run` | Start the development database and engine |
| `just run react` | Start one app. Substitute another registered name or omit it for the picker. |
| `just client::preview` | Build and serve all SPAs through [Deno preview](src/client/web/src/config/serve.ts) (`GWA_PREVIEW_API=local\|production`) |
| `just server::stop` | Stop the development stack and retain its volumes |
| `just ci` | Run formatting, lint, type checks, web tests, Rust unit tests, Podman integration tests and contract checks |
| `just server::ci` | Run server checks including Cargo and Deno dependency audits |

Disposable integration tests use separate projects and temporary ports. They
enable both built-in services and the file notification provider so the suite
can exercise every implementation regardless of the product's service switches.

## Deployment from g14 to rpi5

The g14 workstation builds static assets and prepares the product configuration.
The Pi target uses Cloudflare Tunnel and Caddy on `127.0.0.1:8080`. Caddy serves
the SPAs and proxies HTTP and WebSockets to the engine. The database and gRPC
listeners have no public routes.

| Root command | Output and destination |
| --- | --- |
| `just pi-manifest` | JSON for `/etc/nixos/src/host/rpi5/products/<host>.json` |
| `just client::build` | Each versioned SPA directory goes to `/srv/www/<host>-<name>/` |
| `just server-bundle` | Extract `build/server.tar.gz` into a fresh staging directory and transfer the tree to `/srv/apps/<host>/` |

The companion `apps.nix` checks ports, hostnames and static directory collisions.
Include the generated record in the Nix flake and remove any matching legacy
entry during migration. Review the generated routes with `homelab apps`.
Existing separate-host registrations remain active until explicitly migrated.

The server archive contains source, the shared `deploy.toml`, `config/` and
`server/`. It excludes local `.env` files and runtime state. The included dev
profile still contains development defaults. Provision `GWA_API_TOKEN` and
`GWA_DB_PASSWORD` separately on the Pi. Production requires explicit values
of at least 24 characters and rejects the corresponding development defaults.

Run the [server deployment recipes](src/server/scripts/deploy.just) from
`/srv/apps/<host>/server/`. Use `just deploy initialize` for an empty database
and `just deploy upgrade` for an existing installation. Both run the server
build and CI checks on the target, which needs an ARM64 toolchain. Back up
persistent data before upgrading. The recipe stops the engine before applying
migrations, so plan for downtime.

**Remote activation is manual.** The root deployment commands do not switch a
live release. ARM64 operation, supervision, reboot recovery, backup restoration
and rollback still need verification on the Pi. See [NEXT.md](NEXT.md) for the
remaining work.
