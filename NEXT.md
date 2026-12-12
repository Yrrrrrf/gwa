# Next

Loose ends from the one-origin change (`src/client/web/src/deploy.toml`), outside the web client.

- **CLI: `gwa new-app`** still writes the old `[apps]` table (`name = "subdomain"`) and its
  `--host` flag. Now it only needs to append the name to the `apps` list; there are no
  subdomains anymore. Until then, add the name to `apps` by hand.
- **Server: container tests** do not start here: SurrealDB gets "Permission denied" on its
  `/data` volume under rootless podman, before the engine runs. Not caused by this change;
  the renamed routes (`/operations`) are covered by a Rust router test meanwhile.
- **Server: `cargo audit`** fails because `cargo-audit` is not installed on this machine.
