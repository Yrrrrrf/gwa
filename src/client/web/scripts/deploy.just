# deploy.just — ship · build, preview, publish, and release

[doc('Run quality gate (check + test) (pass -v for detailed logs, -p for parallel)')]
[group('ci')]
[positional-arguments]
ci *flags: (test flags) (check flags)

[doc('Build applications: build/<app>/<version>/<app>.spa (pass -v for detailed logs)')]
[group('deploy')]
[positional-arguments]
build *flags:
    ^{{ CLI }} exec {{ flags }} --title BUILD --select all --cwd 'apps/*' -- {{ EXEC }}vite build

[doc('Preview production build (builds first, then launches preview server)')]
[group('deploy')]
[positional-arguments]
preview *flags: (build flags)
    ^{{ CLI }} exec {{ flags }} --title PREVIEW --select one --cwd 'apps/*' -- {{ EXEC }}vite preview

[confirm("Ship release to production?")]
[doc('Publish build release')]
[group('deploy')]
publish: ci build
    @echo "✓ Published release successfully"

cycle: prepare (ci "-vp") build

# Native runner (Rust): builds an app's web output and packages it with Tauri.
NATIVE := "cargo run --quiet --locked --target-dir native/runner/target --manifest-path native/runner/Cargo.toml --"

[doc('Release an app: build/<app>/<version>/<app>.{spa,exe|dmg|AppImage,apk,ipa}, whatever this machine can build (needs nix develop .#android or .#desktop)')]
[group('deploy')]
[positional-arguments]
release app *flags:
    ^{{ NATIVE }} build {{ app }} {{ flags }}
