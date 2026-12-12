# deploy.just — ship · build, preview, and publish

[doc('Run quality gate (check + test) (pass -v for detailed logs, -p for parallel)')]
[group('ci')]
[positional-arguments]
ci *flags: (test flags) (check flags)

[doc('Build applications: build/<app>/<version>/spa/ (pass -v for detailed logs)')]
[group('deploy')]
[positional-arguments]
build *flags:
    ^{{ CLI }} exec {{ flags }} --title BUILD --select all --cwd 'src/apps/*' -- {{ EXEC }}vite build

[doc('Serve the builds on one origin: production (behind a tunnel that adds TLS). Port and API: deploy.toml [gateway]')]
[group('deploy')]
serve:
    ^deno run -A --config {{ DENO_CONFIG }} src/config/gateway.ts serve

[doc('Build, then serve the builds exactly as production does')]
[group('deploy')]
[positional-arguments]
preview *flags: (build flags) serve

[confirm("Ship release to production?")]
[doc('Publish build release')]
[group('deploy')]
publish: ci build
    @echo "✓ Published release successfully"

cycle: prepare (ci "-vp") build
