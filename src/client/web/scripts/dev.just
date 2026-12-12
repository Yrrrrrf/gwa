# dev.just — run, live preview, and prepare workspace

[doc('Run an app on the dev server')]
[group('dev')]
[positional-arguments]
run *flags:
    ^{{ CLI }} exec {{ flags }} --title DEV --select one --cwd 'src/apps/*' -- {{ EXEC }}vite dev

[doc('Prune all node_modules, .svelte-kit, .vite, .fallow, deno.lock, build/, dist/, paraglide')]
[group('dev')]
[positional-arguments]
prune *flags:
    ^{{ CLI }} rm --glob '**/node_modules' '**/.svelte-kit' '**/.vite' '**/.fallow' '**/build' '**/dist' '**/paraglide' '**/deno.lock'  '**/.svelte-check' {{ flags }}

[doc('Purge caches & lockfiles, reinstall deps, resync generated code')]
[group('dev')]
[positional-arguments]
prepare *flags: (prune flags)
    # tools other tools look up in node_modules: svelte-check-native → tsrs (SVN_ENGINE=tsrs);
    # vue-tsc → typescript@6 (it loads typescript/lib/tsc, which TS 7 no longer ships)
    ^deno install --config {{ DENO_CONFIG }} --entrypoint npm:tsrs npm:typescript@6 npm:vue-tsc
    # every SvelteKit app (src/apps/*/src/routes), including those made by `deno task new-app`
    glob src/apps/*/src/routes | each {|routes| cd ($routes | path dirname | path dirname); ^{{ EXEC }}@sveltejs/kit/svelte-kit sync } | ignore
