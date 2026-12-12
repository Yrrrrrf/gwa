# Architecture

GWA is a template for a project made of **several web apps and one server**. Each app is
its own SPA (Svelte, React and Vue here) built on one shared SDK. The server is a Rust
engine with SurrealDB behind it. One file, `src/client/web/src/deploy.toml`, says where
everything lives, in dev and in production.

```
template/
├── src/client/web/            the web client (Deno, Vite+, just + nushell)
│   ├── src/deploy.toml        ← where every app and the API live: the one source of truth
│   ├── src/apps/<name>/       one app per folder (svelte, react, vue), each its own build
│   ├── src/sdk/               shared by every app: core, api, state, ui
│   ├── src/config/            Vite factory (app.config.ts), deploy.toml (deploy.ts),
│   │                          production server (serve.ts), tooling configs
│   └── build/<app>/<version>/spa/   what `just build` produces
├── src/server/                the server: Rust engine (engine/), SurrealDB (db/), config/,
│                              compose.yaml (Podman pods), tests/
└── src/client/rs/             native client experiments (dioxus, gpui), outside this flow
```

## Where things live: `deploy.toml`

```toml
domain = "yrrrrrf.dev"
host = "gwa"                    # production: https://gwa.yrrrrrf.dev
api = "http://127.0.0.1:8080"   # where this machine's server listens

[apps]                          # name = dev port; the path is always /<name>/
svelte = 5173
react = 5174
vue = 5175
```

|            | an app                              | the API                                  |
| ---------- | ----------------------------------- | ---------------------------------------- |
| dev        | `http://localhost:<port>/<name>/`   | `/api/*` on every app's port → `api`     |
| production | `https://<host>.<domain>/<name>/`   | `https://<host>.<domain>/api/*` → `api`  |

Every app is served at `/<name>/` in both: only the origin in front changes. `/api` always
loses its prefix on the way (`/api/health` reaches the server's `/health`), which is why no
server route may start with `/api`. The app name `api` is reserved, and `/` goes to the first
app in `[apps]`.

Both sides read and validate this file: the client in `src/config/deploy.ts`, the server in
`src/server/scripts/_shared.just`, which derives its public origin and production CORS
(`https://<host>.<domain>`) from it. Nothing else holds an address.

## Dev: one Vite per app

```
browser ──▶ localhost:5174/react/ ──▶ vite dev (react)
                       └── /api/* ──▶ Vite proxy ──▶ 127.0.0.1:8080 (server)
browser ──▶ localhost:5175/vue/   ──▶ vite dev (vue)  …same /api proxy
```

`just run react` (or `just run` and pick from a list) is plain `vite dev` in the foreground,
one terminal per app. `src/config/app.config.ts` gives each app, from `deploy.toml`:

- its **base** `/<name>/` and its **port** (strict: the other apps link to exactly that port);
- the **`/api` proxy**, so the SDK calls `/api` on its own origin: no CORS, no URLs in code;
- **`__GWA__`**, a build constant read by `@sdk/core` `gwa()`: every app's name, port, path
  and logo, and whether this is dev;
- **`<base>version.json`** (`{name, version}`), how other apps see that this one is up.

Each app shows a button per other app (`@sdk/ui` `AppSwitcher`): its logo and a green dot
when its `version.json` answers, plus a dot for the API (`/health`, then `/ready`). In dev
the button links to `<this page's host>:<port>/<name>/`, so it also works from a phone on
the LAN. Different ports are different browser origins: apps share cookies, not storage.

## Production: one origin

```
browser ──▶ https://gwa.yrrrrrf.dev ──▶ tunnel (TLS) ──▶ 127.0.0.1:4173  `just serve`
                                                          ├── /<app>/* → build/<app>/<version>/spa/
                                                          └── /api/*   → 127.0.0.1:8080 (server)
```

`just build` builds every app into `build/<app>/<version>/spa/`, with `dev: false` in its
`__GWA__`, so links between apps are plain paths. `just serve` (`src/config/serve.ts`) is
the production web server:

- each app's files, with SPA routes falling back to its `index.html` (a missing file is a 404);
- `/` → the first app and `/<app>` → `/<app>/` (308);
- a year of cache for hashed files (`assets/`, `_app/immutable/`), `no-cache` for the rest;
- `/api/*`, HTTP and WebSockets, to the server without the prefix and without the browser's
  `Origin` (same origin for the browser, so CORS never applies).

It listens on `127.0.0.1:4173` (`GWA_SERVE_PORT`). TLS comes from what is in front (a
Cloudflare tunnel, or any TLS proxy). `just preview` is `just build` then `just serve`.
Each app builds and deploys on its own: replacing one `build/<app>/` changes nothing else.

## The client

- **Apps** (`src/apps/<name>/`): a `deno.json` (`@apps/<name>`, its version), a
  `vite.config.*` calling `defineGWA`, its logo at `src/lib/assets/<name>.svg`, and a
  `#lib` barrel re-exporting what it uses from the SDK.
- **SDK** (`src/sdk/`):
  - `core`: `gwa()`, `selfApp()`, `otherApps()`, `appUrl()`, `probeApp()`;
  - `api`: `createClient()` for the server (`/health`, `/ready`, `/operations`, `/ws`),
    always at `<page origin>/api`;
  - `state`: Svelte stores;
  - `ui`: Svelte components (`Counter`, `Icon`, `AppSwitcher`), with React and Vue bridges.
- **No `package.json`**: everything resolves through `src/deno.json` (workspace) and the
  Vite aliases. Recipes pass `--config src/deno.json`.
- **SvelteKit** takes its base as `paths.base` and writes `.svelte-kit/` in its own folder
  (`outDir`), wherever the config is loaded from.

## The server

The Rust engine (`src/server/engine/`) serves HTTP on 8080 (`/health`, `/ready`,
`/operations`, `/operations/{service}/{operation}`, `/rpc`, `/ws`, `/artifacts/{id}`) and gRPC
on 50051, from the protobuf contracts in `config/contracts/`. SurrealDB holds the data
(`db/`: definitions, migrations, seeds). `just run` in `src/server/` starts both as Podman
pods from `compose.yaml`. Profiles (`config/profiles/dev.toml`, `prod.toml`) set the rest;
secrets come from the environment (`config/env.example`). See `src/server/README.md`.

## Commands (web client, from `src/client/web/`)

| command          | does                                                              |
| ---------------- | ----------------------------------------------------------------- |
| `just run [app]` | `vite dev` for one app on its port (no name: pick from a list)    |
| `just build`     | every app → `build/<app>/<version>/spa/`                          |
| `just serve`     | production: the builds and `/api` on one origin                   |
| `just preview`   | build, then serve                                                 |
| `just ci`        | format, lint, types, tests                                        |
| `just prepare`   | clean caches and lockfiles, reinstall, sync SvelteKit             |

## Checks

`just ci` runs every check. The two sides agree because both test the same file:

- `src/config/deploy.test.ts`: every `deploy.toml` mistake, each app's folder, name and
  logo, the production routes, what each app is told.
- `src/config/serve.test.ts`: production over fake builds and a fake API (fallback,
  redirects, cache, `/api` prefix and `Origin`, WebSockets, a down API).
- `src/sdk/*`: `gwa()`, `appUrl()`, `probeApp()`, and the API client against `deploy.toml`'s
  real origins.
- Each app's test: it is told its own name, path and logo, never another app's.
- Server (`src/server/tests/`): the same `deploy.toml` mistakes refused, its public origin
  and CORS derived from it, and `api` matching its default HTTP port; a Rust test checks
  nothing answers under `/api`.

## Adding an app

1. `gwa new-app <name>` (from `src/client/web/`) copies an app folder.
2. Add `<name> = <free port>` to `[apps]` in `deploy.toml`.
3. `just run <name>`; it appears in every app's buttons, and `just build` builds it.

## Conventions

- `deploy.toml` holds addresses only: no secrets (`VITE_*` and `__GWA__` end up public).
- No CI workflows and no tracked lockfiles in this repository.
- Notes on what is still open: `NEXT.md`.
