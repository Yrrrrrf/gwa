# GWA roadmap

- [x] **Shared configuration**. One product manifest, shared validation, CLI registration, root Just modules, manifest-derived Podman image prefixes and isolated runtime projections.
- [x] **Server foundation**. Rootless volume creation, concurrent stacks, engine-to-SurrealDB HTTP RPC connection, record-auth proxy (`/auth/{signup,signin,session}`) and dependency-aware `/ready` probe.
- [x] **Web client foundation**. One translations folder compiled by Paraglide, import paths written once, environment-isolated build outputs (`prod` / `demo` / `webview`) and explicit `local|production` preview plans.
- [ ] **Application integration**. Add generated TypeScript operation bindings and a persistent example shared across frontends.
- [ ] **Edge deployment & recovery**. Stage and activate releases atomically, automate volume backup/restoration, verify security headers and exercise rollback on target hosts.
- [ ] **Developer workflow**. Extend CLI scaffolding to services, automate contract generation and expand multi-surface device verification (`dioxus`, `gpui`, `gwa-native`).
