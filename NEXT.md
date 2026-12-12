# Next

Loose ends outside the web client (see ARCHITECTURE.md for how the pieces fit).

- **CLI: `gwa new-app`** still writes `name = "subdomain"` into `[apps]` (and has a `--host`
  flag). `[apps]` now maps each app to its dev port: it should append `<name> = <next free
  port>` (the highest port in `[apps]` + 1). Until then, add that line by hand.
- **Server: container tests** do not start here: SurrealDB gets "Permission denied" on its
  `/data` volume under rootless podman, before the engine runs. Not caused by these changes;
  the server's routes (`/operations`) are covered by a Rust router test meanwhile.
- **Server: `cargo audit`** fails because `cargo-audit` is not installed on this machine.
- **Root `justfile`** does not load: it imports `src/client/justfile` and `src/server/server.just`,
  which no longer exist (the client moved to `src/client/web/`, the server's is
  `src/server/justfile`). Use `just` inside `src/client/web/` and `src/server/` until then.
- **Later: apps that share state** (one counter across apps, synced through the server) once
  each app deploys well on its own.
