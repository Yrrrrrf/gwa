[doc('Format all code namespaces')]
[group('check')]
fmt: client::fmt server::fmt
    ^deno fmt src/config

[doc('Lint all code namespaces')]
[group('check')]
lint: client::lint server::lint
    ^deno lint src/config

[doc('Type-check all code namespaces')]
[group('check')]
types: client::types server::types
    ^deno check --no-config src/config/resolve.ts

[doc('Audit all code namespaces')]
[group('check')]
audit: client::audit

[doc('Run all quality gates (changes no source file)')]
[group('check')]
check: client::check server::fmt-check server::lint server::types
    ^deno fmt --check src/config
    ^deno lint src/config
    ^deno check --no-config src/config/resolve.ts
