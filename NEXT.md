# GWA roadmap

- [x] **Shared configuration**. One product manifest, shared validation, CLI registration, root Just modules and isolated runtime projections.
- [ ] **Server foundation**. Rootless volume creation and concurrent stacks have been verified locally. Connect the engine to SurrealDB and make readiness reflect required dependencies.
- [ ] **Application integration**. Add user sessions, per-operation authorization, generated TypeScript bindings and a persistent example shared by two frontends. Keep the machine token out of browser code.
- [ ] **Pi deployment**. Single-origin Caddy routing and the product registry are available. Validate ARM64 builds, resource use, supervision, tunnel traffic and reboot recovery on the Pi.
- [ ] **Recovery**. Stage and activate releases atomically, test backup restoration and failed migrations, verify browser headers and monitoring, and exercise rollback.
- [ ] **Developer workflow**. Extend scaffolding to services, automate contract generation and release deployment, and add an integrated dashboard.
