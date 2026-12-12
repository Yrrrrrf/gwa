[doc('Run full CI pipeline (check + test)')]
[group('deploy')]
ci: check test

[doc('Deploy application stack')]
[group('deploy')]
deploy:
    error make {msg: "Root deploy is not built yet: the server deploys with src/server (just deploy there), the web builds are served by the gateway (src/client/web: just serve). See docs/todo.md."}

[doc('Publish full release')]
[group('deploy')]
publish: ci deploy
