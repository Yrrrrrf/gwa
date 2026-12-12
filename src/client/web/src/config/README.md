# Client Configuration Architecture & Tooling Constraints

Dense reference for `config/` tooling, module resolution rules, and environmental constraints across Deno 2, SvelteKit 3, TypeScript, and Vite+.

---

## 🏛️ System Invariants & Monorepo Model

- **No per-package `package.json`**: The workspace relies exclusively on `src/deno.json` (`"workspace": ["./sdk/**", "./apps/**"]`; recipes pass `--config src/deno.json` since Deno only searches upward), `config/tsconfig.json`, and Vite resolver aliases.
- **Dual module resolution**:
  - Deno runtime: Resolves imports via `src/deno.json` (`"@sdk": "./sdk/mod.ts"`, `"@sdk/*": "./sdk/*"`).
  - Bundler / IDE: Resolves imports via `config/app.config.ts` (`resolve.alias`) and `config/tsconfig.json` (`compilerOptions.paths`).
- **Canonical SDK specifier**: Standardized on `@sdk` (root `sdk/mod.ts`) and `@sdk/*` (submodules: `@sdk/ui`, `@sdk/state`, `@sdk/core`, `@sdk/api`).

---

## 📄 File Matrix: What, How, Why & Constraints

### 1. `app.config.ts`

- **What**: Reusable Vite configuration factory (`defineGWA`) for every app: its `base` path and `__GWA__` info from `deploy.toml` (see 6), `version.json`, the output folder, vendor chunks (`vendorChunks: false` for SvelteKit), SDK aliases.
- **How**:
  - Anchors `@sdk` and `@sdk/*` using `new URL("../sdk", import.meta.url).pathname` (stable Web API, immune to `process.cwd()` drift).
  - Returns `defineConfig({ ... })` synchronously with `tailwindcss()` and `sveltekit({ adapter })`.
- **Why**:
  - **IDE Constraint**: VS Code Svelte extension (`@sveltejs/load-config`) inspects `vite.config.mts` directly in the absence of `svelte.config.js`. Wrapping `defineConfig(async () => ...)` causes the language server to fail to extract `vite-plugin-sveltekit-setup` options, triggering:
    `Error: No Svelte configuration found in vite config. Is @sveltejs/vite-plugin-svelte configured?`
  - Vite natively accepts asynchronous plugin promises (`sveltekit()`) directly in the `plugins: [...]` array.
- **Evolution**:
  - _Phase 1_: Used Node polyfill shims (`RuntimeEnv`, `createLibAliases`, `getAppRoot`) from `_shared.ts`.
  - _Phase 2 (broken)_: Replaced with raw relative path `"/src/lib/$1"` and async factory wrapper.
  - _Phase 3 (current)_: Zero-shim, synchronous, portable `import.meta.url` resolution.

### 2. `sdk.config.ts`

- **What**: Vite configuration factory (`defineSveltePkg`) for SDK component and state packages (`@sdk/ui`, `@sdk/state`).
- **How**: Injects `@tailwindcss/vite` and `@sveltejs/vite-plugin-svelte` with `compilerOptions: { runes: true }` and `configFile: false`.
- **Why**:
  - Allows standalone UI and reactive rune stores (`.svelte.ts`) to compile under Vitest without requiring SvelteKit routing or an app container.
  - `configFile: false` suppresses missing `svelte.config.js` warnings for non-SvelteKit packages.
- **Evolution**: Renamed from `defineGwaPkg` to `defineSveltePkg` to align with modern Svelte 5 package conventions.

### 3. `tsconfig.json`

- **What**: Base TypeScript configuration inherited by all applications and SDK packages.
- **How**:
  - Declares single-wildcard paths:
    ```json
    "paths": {
      "@sdk": ["../sdk/mod.ts"],
      "@sdk/*": ["../sdk/*/src/mod.ts", "../sdk/*"],
      "#lib": ["./src/lib/mod.ts"],
      "#lib/*": ["./src/lib/*"]
    }
    ```
  - Omits `"include"` to allow extending packages (`apps/vision`, `sdk/ui`, `sdk/state`) to define their own scope.
- **Why**:
  - **TS Invariant**: TypeScript syntax prohibits multiple asterisks (e.g. `"@sdk/*/*"`), warning: `Pattern can have at most one '*' character`.
  - **Path Anchor Rule**: Paths in `tsconfig.json` resolve relative to the directory containing the config (`config/`). Therefore, `../sdk/mod.ts` correctly navigates from `config/` to `sdk/`.
- **Evolution**:
  - _Phase 1_: Hardcoded per-SDK paths (`@sdk/core`, `@sdk/api`, `@sdk/state`, `@sdk/ui`).
  - _Phase 2 (broken)_: Invalid double-asterisk wildcard `"@sdk/*/*"`.
  - _Phase 3 (current)_: Declarative `@sdk` and dual-target single-wildcard `@sdk/*`.

### 4. `vitest.config.ts`

- **What**: Root Vitest test runner configuration for poly-runner test suite.
- **How**: `projects: ["./sdk/*/vite.config.ts", "./apps/*/vite.config.*"]`.
- **Why**:
  - **Vitest Glob Invariant**: Vitest matches files and directories in `test.projects`. If a bare glob like `"./sdk/*"` matches a standalone file like `sdk/mod.ts`, Vitest throws:
    `Startup Error: The projects glob matched a file "sdk/mod.ts", but it should also either start with "vitest.config"/"vite.config"`
  - Explicitly targeting config files (`*/vite.config.*`) guarantees Vitest only initializes packages configured for Vitest, leaving pure Deno packages (`sdk/core`, `sdk/api`) to `deno test`.
- **Evolution**:
  - _Phase 1_: Dynamic filesystem crawling with `discoverDirs()` in `_shared.ts`.
  - _Phase 2 (broken)_: Blind glob `projects: ["./sdk/*", "./apps/*"]`.
  - _Phase 3 (current)_: Config-targeted glob pattern.

### 5. `oxfmtrc.json`, `oxlintrc.json` & `fallowrc.json`

- **oxfmtrc.json**: Formatting rules for [oxfmt](https://oxc.rs) (tabs, double quotes, semicolons, trailing commas). Runs via `just fmt`.
- **oxlintrc.json**: Lint rules for [oxlint](https://oxc.rs) (`correctness` category as errors). Runs via `just lint`.
- **fallowrc.json**: Unused dependency and dead-code detection configuration.

### 6. `deploy.ts` (reads `deploy.toml`)

- **What**: `deploy.toml` is the one source of every public address, shared with the server. Everything lives on **one origin**, by path: `/` is the `home` app, `/<app>/` every other app in `apps`, `/api/*` the server (with the `/api` prefix removed). The gateway (`[gateway]`: its port, and where `/api` goes) is that origin in dev and in production; production is reached as `https://<host>.<domain>` through a tunnel that adds TLS.
- **How**: `parseDeploy` validates the file (unknown keys, names, `home` in `apps`, `api` reserved, port and URL shapes); `checkApps` checks each app has `apps/<name>/deno.json` named `@apps/<name>` and its logo `src/lib/assets/<name>.svg`; `route()` decides who answers a path. `app.config.ts` gives each app its `base` (`kitBase` for SvelteKit's `paths.base`) and injects `gwaInfo` as the `__GWA__` constant, which `@sdk/core` `gwa()` reads: app names, paths and logos, and `/api`. Each build also gets `<base>version.json` (`{name, version}`), what the app buttons probe.
- **Why one origin**: no CORS (the API is same-origin), apps share `localStorage`, cookies and `BroadcastChannel` (`@sdk/state` `createSharedState`), and no app knows another's URL: links are plain paths, identical in dev and production. The trade-off: apps are not isolated from each other, which fits apps of one project sharing one SDK.
- **Why `__GWA__`, not `import.meta.env.GWA`**: Vitest backs `import.meta.env` with the shared process environment and loads every project's config, so one app's value leaked into another app's tests. The app tests assert each app sees itself.
- **Rules**: run `gwa new-app <name>` from the web client, then add the name to `apps`. Moving the deployment means editing `domain`/`host`, rebuilding the client and restarting the server. The server checks the same file (`src/server/scripts/_shared.just`) and a server test checks `gateway.api` points at the server's default HTTP port.

### 7. `gateway.ts` (the one origin, dev and production)

- **`just run [app...]`**: `gateway.ts dev` binds `gateway.port`, starts `vite dev` for each app on a free port (all apps, or those named) and forwards to it: HTTP and WebSockets (live reload), paths unchanged. `/api/*` goes to `gateway.api` without the prefix and without the browser's `Origin` (the gateway is the caller). An app not started answers 502 and shows as offline in the other apps' buttons. Ctrl-C stops every app.
- **`just serve`** (production) / **`just preview`** (build, then serve): `gateway.ts serve` serves `build/<app>/<version>/spa/` with `@std/http` `serveDir`: SPA fallback to the app's `index.html`, `/react` → `/react/`, a year of cache for hashed files (`assets/`, `_app/immutable/`), `no-cache` for the rest. It listens on 127.0.0.1: put a tunnel (Cloudflare) or any TLS proxy in front.
- **Per machine**: `GWA_GATEWAY_PORT` and `GWA_GATEWAY_API` override `[gateway]` (like the server's ports in its `.env`).
- **Why no Caddy/nginx**: the gateway already is the static server and the `/api` proxy, from the same `route()`; one implementation, tested once, for dev and production.
- **Tests** (`config/*.test.ts`): the gateway against fake apps and a fake API (paths, prefix, `Origin`, WebSockets with subprotocol, 502s), and serving fake builds as production must.
