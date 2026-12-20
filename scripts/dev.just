# Run the server separately with `just server::run`.
[doc('Run a web app (use server::run for the backend)')]
[group('dev')]
run app="": (client::run app)

[doc('Build all namespaces')]
[group('dev')]
build: client::build server::build

[doc('Clear cache. Remove and reinstall dependencies')]
[group('dev')]
prepare: client::prepare server::prepare

[doc('Use the pi agent to create an skill based on the pkg')]
[group('ai')]
create-skill:
    #!/usr/bin/env nu
    # todo: Use the pi command -p to pass a prompt for the agent to use azathoth then create the skills for the current pkg!
    uvx azathoth ingest .  # this creates a new file with the content of the current repo! :D
    # then this project must handle the pipeline to create the skill from this new file.
    deno run -A npm:@earendil-works/pi-coding-agent -p "prompt"
