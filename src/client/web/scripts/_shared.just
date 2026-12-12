# _shared.just — vars, private helpers, and the front door. Shared into every
# layer via `import`; settings and variables live here once.

PROJECT := "gwa-client"
VERSION := "0.1.0"
CLIENT_DIR := parent_directory(source_directory())
CLI := "deno run -A jsr:@yrrrrrf/dv@0.0.5"
# Runs an npm package binary: `{{ EXEC }}vite dev`. Swap this one line to change the runner (e.g. "bunx ").
# deno.json lives in src/: Deno only looks for it upwards, so every run names it (absolute, works from any cwd).
DENO_CONFIG := justfile_directory() / "src/deno.json"
EXEC := "deno run -A --config " + DENO_CONFIG + " npm:"
# EXEC for the matrix rules' JSON command lists: "{exec}vitest" becomes "deno", "run", "-A", "--config", "<web>/src/deno.json", "npm:vitest".
EXEC_JSON := '"' + replace(EXEC, ' ', '", "')
JUSTFILE := CLIENT_DIR / "justfile"

[default]
[doc('List all available client recipes')]
[group('meta')]
list:
    ^{{ CLI }} list --justfile '{{ JUSTFILE }}'

[doc('Choose a recipe and app target')]
[group('meta')]
menu:
    ^{{ CLI }} menu --justfile '{{ JUSTFILE }}' --complete run 'src/apps/*' --complete preview 'src/apps/*' --complete build 'src/apps/*'

[group('meta')]
[private]
_clean-tree:
    git diff --quiet || (echo "working tree dirty" && exit 1)

[doc('Compile an inlang project into a paraglide runtime')]
[group('build')]
_paraglide project outdir:
    ^{{ EXEC }}@inlang/paraglide-js compile --project "{{ project }}" --outdir "{{ outdir }}" --emit-ts-declarations
