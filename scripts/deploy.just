[doc('Run full CI pipeline (check + test)')]
[group('deploy')]
ci: check test

[doc('Deploy application stack')]
[group('deploy')]
deploy:
    error make {msg: "Remote activation is manual. See ARCHITECTURE.md for pi-manifest and server-bundle."}

[doc('Publish full release')]
[group('deploy')]
publish: ci deploy

# Export only nonsecret Caddy/ingress metadata. Redirect to products/<host>.json.
[group('deploy')]
pi-manifest:
    @^deno run --no-config --allow-read src/config/resolve.ts pi

# A standalone server tree, with the same relative layout as the source checkout.
[group('deploy')]
server-bundle:
    @mkdir build
    @^tar -C src --exclude=node_modules --exclude=target --exclude=.state --exclude=.env -czf (pwd | path join build server.tar.gz) deploy.toml config server/server.toml server/justfile server/.containerignore server/compose.yaml server/scripts server/contracts server/.env.example server/db server/engine server/tests
