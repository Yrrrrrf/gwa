# deploy.just — ship · build, preview, and publish

[doc('Run quality gate (check + test) (pass -v for detailed logs, -p for parallel)')]
[group('ci')]
[positional-arguments]
ci *flags: i18n (test flags) (check flags)

[doc('Generate the types of every SvelteKit app in apps/ and drafts/')]
[group('build')]
[private]
_sync-kit:
    glob 'src/{apps,drafts}/*/src/routes' | each {|routes| cd ($routes | path dirname | path dirname); ^{{ EXEC }}@sveltejs/kit/svelte-kit sync } | ignore

[doc('Build applications: build/<app>/<version>/[env/]spa/ (pass -v for detailed logs)')]
[group('deploy')]
[positional-arguments]
build *flags: i18n _sync-kit
    ^{{ CLI }} exec {{ flags }} --title BUILD --select all --cwd 'src/apps/*' -- {{ EXEC }}vite build

[doc('Preview static builds and /api locally (GWA_SERVE_PORT=4173, GWA_PREVIEW_API=local|production)')]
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
    error make {msg: "No remote target configured. Use the root pi-manifest recipe to prepare ingress routing."}

cycle: prepare (ci "-vp") build
