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

[doc('Preview static builds and /api locally (GWA_SERVE_PORT, default 4173)')]
[group('deploy')]
serve:
    @^deno run -A --config {{ DENO_CONFIG }} src/config/serve.ts

[doc('Build, then preview all applications locally')]
[group('deploy')]
[positional-arguments]
preview *flags: (build flags) serve

[confirm("Ship release to production?")]
[doc('Publish build release')]
[group('deploy')]
publish: ci build
    error make {msg: "No remote target configured. Use the root pi-manifest recipe to prepare Caddy routing."}

cycle: prepare (ci "-vp") build
