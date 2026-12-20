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

[doc('Run all quality gates')]
[group('check')]
check: fmt lint types
