# dev.just — run, live preview, and prepare workspace

[doc('Run one app with vite dev on its client/deploy.toml port (no name: pick it from a list). One terminal per app')]
[group('dev')]
[script]
run app="":
    let apps = (^deno run --no-config --allow-read ../../config/resolve.ts apps | from json)
    # No name: pick one (Esc cancels). The list is client/deploy.toml's [apps], in its order.
    let app = if ('{{ app }}' | is-empty) {
        try { ^gum choose --header 'Run which app?' ...$apps } catch { exit 0 }
    } else { '{{ app }}' }
    if $app not-in $apps { error make {msg: $"($app) is not in client/deploy.toml [apps]: ($apps | str join ', ')"} }
    # Plain Vite in the foreground: its own output, colors and keys (h, r, o, q). The port and
    # the /<app>/ path come from client/deploy.toml through config/app.config.ts.
    cd $"src/apps/($app)"
    ^deno run -A --config {{ DENO_CONFIG }} npm:vite dev

[doc('Prune all node_modules, .svelte-kit, .vite, .fallow, build/, dist/ and compiled translations')]
[group('dev')]
[positional-arguments]
prune *flags:
    ^{{ CLI }} rm --glob '**/node_modules' '**/.svelte-kit' '**/.vite' '**/.fallow' '**/build' '**/dist' '**/.paraglide' '**/.svelte-check' {{ flags }}

[doc('Purge caches, reinstall deps, compile i18n, and resync generated code')]
[group('dev')]
[positional-arguments]
prepare *flags: (prune flags)
    # tools other tools look up in node_modules: svelte-check-native → tsrs (SVN_ENGINE=tsrs);
    # vue-tsc → typescript@6 (it loads typescript/lib/tsc, which TS 7 no longer ships)
    ^deno install --config {{ DENO_CONFIG }} --entrypoint npm:tsrs npm:typescript@6 npm:vue-tsc
    ^just --justfile '{{ JUSTFILE }}' i18n
    # every SvelteKit app (src/apps/*/src/routes), including those made by `gwa new-app`
    glob src/apps/*/src/routes | each {|routes| cd ($routes | path dirname | path dirname); ^{{ EXEC }}@sveltejs/kit/svelte-kit sync } | ignore
