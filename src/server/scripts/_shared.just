# Only this root imports the five recipe files; no component Justfiles.
list:
    just --list --unsorted
menu:
    just _exec menu --justfile justfile

[private]
[script]
_exec *argv:
    def --wrapped main [...argv: string] {
        ^deno run --config tests/deno.json --allow-run --allow-read --allow-env --allow-write --allow-net jsr:@yrrrrrf/dv@0.0.4/cli ...$argv
    }

[private]
[script]
_resolve profile="dev" scope="runtime":
    def main [profile: string, scope: string] {
        if $profile not-in [dev prod] { error make {msg: "profile must be dev or prod"} }
        let args = if $scope == project { [project $profile] } else { [$profile] }
        let resolved = (^deno run --no-config --allow-read ../config/resolve.ts ...$args | from json)
        let project = ($env.GWA_PROJECT? | default $resolved.project)
        let test = ($profile == dev and $project =~ '^gwa-test-[a-z0-9-]+$' and $project !~ '-(dev|prod)$')
        if not $test and $project != $resolved.project { error make {msg: "profile/project mismatch"} }
        $resolved | upsert project $project | insert test $test | to json --raw | print
    }

[private]
[script]
_project profile="dev":
    def main [profile: string] { ^just _resolve $profile project | from json | get project | print }

# Generate once at the public operation boundary. Observation helpers only read.
[private]
[script]
_environment profile="dev":
    def main [profile: string] {
        let deploy = (^just _resolve $profile | from json)
        let project = $deploy.project
        let session = $".state/($project).session"
        if ($session | path exists) and (($env.GWA_SESSION? | default "") != (open --raw $"($session)/owner" | str trim)) {
            error make {msg: "stop the active session before changing its configuration"}
        }
        mut cfg = ($deploy | select server database services worker auth profile | upsert profile.project $project | upsert profile.test $deploy.test)
        let dev = {dev_api_token: "gwa-development-token", dev_db_password: "gwa-development-password"}
        mut token = ($env | get -o $cfg.auth.token_env | default "")
        mut password = ($env | get -o $cfg.database.password_env | default "")
        if $profile == dev {
            if ($token | str trim | is-empty) { $token = $dev.dev_api_token }
            if ($password | str trim | is-empty) { $password = $dev.dev_db_password }
        } else {
            if ($token | str length) < 24 or ($password | str length) < 24 or $token == $dev.dev_api_token or $password == $dev.dev_db_password { error make {msg: "production requires explicit non-development credentials of at least 24 characters"} }
        }
        if $token =~ '[\r\n]' or $password =~ '[\r\n]' { error make {msg: "credentials cannot contain newlines"} }
        let host = $deploy.bind
        if ($env.GWA_HOST? | default $host) != $host { error make {msg: "set dev.bind in deploy.toml, production is loopback only"} }
        # Disposable tests reserve ephemeral ports. Real deployments use the manifest exclusively.
        let overrides = [GWA_DB_PORT GWA_HTTP_PORT GWA_GRPC_PORT GWA_DB_NS GWA_DB_NAME]
        if not $deploy.test and ($overrides | any {|key| $key in $env }) { error make {msg: "set ports in deploy.toml and the database name in server.toml"} }
        let dbport = ($env.GWA_DB_PORT? | default $deploy.ports.db | into int)
        let httpport = ($env.GWA_HTTP_PORT? | default $deploy.ports.http | into int)
        let grpcport = ($env.GWA_GRPC_PORT? | default $deploy.ports.grpc | into int)
        if $deploy.test {
            let ports = [$dbport $httpport $grpcport]
            if ($ports | any {|p| $p < 1 or $p > 65535 }) or ($ports | uniq | length) != 3 { error make {msg: "invalid test ports"} }
            # The consumer suite exercises every built-in operation, independent of product toggles.
            $cfg = ($cfg | upsert server.public_origin $"http://($host):($httpport)" | upsert services.notify.enabled true | upsert services.report.enabled true | upsert services.notify.provider "file")
        }
        let ns = ($env.GWA_DB_NS? | default $cfg.database.namespace)
        let database = ($env.GWA_DB_NAME? | default $cfg.database.database)
        for identifier in [$ns $database] { if $identifier !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' { error make {msg: "invalid database identifier"} } }
        let package = (open engine/Cargo.toml).package
        let inputs = ([.containerignore engine/Cargo.toml engine/build.rs engine/engine.Dockerfile db/db.Dockerfile] | append (glob 'engine/src/**/*.rs') | append (glob "engine/Cargo.lock") | append (glob 'contracts/**/*.proto') | sort)
        let digest = ($inputs | each {|file| let relative = ($file | path expand | path relative-to (pwd)); $"($relative):((open --raw $file) | hash sha256)"} | append $cfg.database.version | str join (char newline) | hash sha256 | str substring 0..11)
        mkdir .state
        ^chmod 700 .state
        let runtime = ($".state/($project).toml" | path expand)
        let db_internal_port = ($cfg.database.bind | split row ':' | last)
        let db_url = $"http://($project)-db:($db_internal_port)"
        let db_runtime = {
            url: $db_url,
            namespace: $ns,
            database: $database,
            access: $cfg.database.access,
            signup_fields: $cfg.database.signup_fields,
            user: $cfg.database.user,
            password_env: $cfg.database.password_env
        }
        let image_prefix = $deploy.host
        # Mount only runtime fields, never development credentials or tool policy.
        let projection = ($cfg | select server worker auth services | insert database $db_runtime | insert profile ($cfg.profile | select name log_format))
        let vars = {
            GWA_PROJECT: $project, GWA_IMAGE_PREFIX: $image_prefix, GWA_VERSION: $package.version, GWA_IMAGE_TAG: $"($package.version)-($digest)", GWA_RUST_VERSION: $package.rust-version,
            GWA_DB_VERSION: $cfg.database.version,
            GWA_API_TOKEN: $token, GWA_API_TOKEN_ENV: $cfg.auth.token_env, GWA_DB_PASSWORD: $password, GWA_DB_PASSWORD_ENV: $cfg.database.password_env,
            GWA_DB_USER: $cfg.database.user, GWA_DB_NS: $ns, GWA_DB_NAME: $database,
            GWA_DB_BIND: $cfg.database.bind, GWA_DB_PATH: $cfg.database.path,
            GWA_DB_INTERNAL_PORT: $db_internal_port,
            GWA_HTTP_INTERNAL_PORT: ($cfg.server.http_bind | split row ':' | last),
            GWA_GRPC_INTERNAL_PORT: ($cfg.server.grpc_bind | split row ':' | last),
            GWA_DB_PORT: ($dbport | into string), GWA_HTTP_PORT: ($httpport | into string), GWA_GRPC_PORT: ($grpcport | into string),
            GWA_HOST: $host, GWA_DB_URL: $"http://($host):($dbport)", GWA_HTTP_URL: $"http://($host):($httpport)", GWA_GRPC_ADDR: $"($host):($grpcport)",
            GWA_PUBLIC_ORIGIN: $cfg.server.public_origin,
            GWA_RESTART_POLICY: $cfg.profile.restart_policy,
            GWA_NETWORK: $"($project)-network", GWA_DB_VOLUME: $"($project)-database", GWA_ARTIFACT_VOLUME: $"($project)-artifacts", GWA_CONFIG: $runtime
        }
        let suffix = (random uuid)
        let config_tmp = $"($runtime).($suffix).tmp"
        let state = $".state/($project).json"
        let state_tmp = $"($state).($suffix).tmp"
        $projection | to toml | save $config_tmp
        {config: $cfg, env: $vars} | to json | save $state_tmp
        ^chmod 644 $config_tmp
        ^chmod 600 $state_tmp
        # The running engine keeps its settings until the new ones are known to start. Without an
        # image there is nothing to ask yet; `deploy` always builds it first.
        if $profile == prod {
            let image = $"localhost/($image_prefix)-engine:($vars.GWA_IMAGE_TAG)"
            if (^podman image exists $image | complete).exit_code == 0 {
                let check = (with-env $vars { ^just _accepts $image $config_tmp } | complete)
                if $check.exit_code != 0 {
                    rm $config_tmp $state_tmp
                    error make {msg: $"the engine refuses these settings, nothing was changed: ($check.stderr)"}
                }
            }
        }
        mv --force $config_tmp $runtime
        mv --force $state_tmp $state
    }

# Ask an engine image whether it would start with this runtime file. The rules live only in the engine.
[private]
[script]
_accepts image file:
    def main [image: string, file: string] {
        ^podman run --rm --network none --security-opt label=disable --env GWA_CONFIG=/config/runtime.toml --env $env.GWA_API_TOKEN_ENV --volume $"($file | path expand):/config/runtime.toml:ro" $image --check
    }

[private]
[script]
_state profile="dev":
    def main [profile: string] {
        let project = (^just _project $profile | str trim)
        let path = $".state/($project).json"
        if not ($path | path exists) { error make {msg: "no runtime snapshot; use just run or just prepare first"} }
        open $path | to json | print
    }

[private]
[script]
_compose profile unit *argv:
    def --wrapped main [profile: string, unit: string, ...argv: string] {
        if $unit not-in [db engine] { error make {msg: "unit must be db or engine"} }
        let state = (^just _state $profile | from json)
        load-env $state.env
        $env.GWA_POD = $"($state.env.GWA_PROJECT)-($unit)-pod"
        ^podman-compose --podman-path podman -f compose.yaml -p $"($state.env.GWA_PROJECT)-($unit)" --profile $unit ...$argv
    }

[private]
[script]
_images profile="dev":
    def main [profile: string] {
        # Build order is real: the engine reuses the DB image's Nushell binary.
        ^just _compose $profile db build db
        ^just _compose $profile engine build engine
    }

[private]
[script]
_volumes profile="dev":
    def main [profile: string] {
        let vars = (^just _state $profile | from json).env
        for volume in [$vars.GWA_DB_VOLUME $vars.GWA_ARTIFACT_VOLUME] {
            let exists = (^podman volume exists $volume | complete)
            if $exists.exit_code == 0 {
                let owner = (^podman volume inspect $volume | from json | first | get Labels.gwa_project?)
                if $owner != $vars.GWA_PROJECT { error make {msg: $"refusing unowned volume ($volume)"} }
            } else if $exists.exit_code == 1 {
                let created = (^podman volume create --uid 65532 --gid 65532 --label $"gwa_project=($vars.GWA_PROJECT)" $volume | complete)
                if $created.exit_code != 0 { error make {msg: $created.stderr} }
            } else { error make {msg: $exists.stderr} }
        }
    }

[private]
[script]
_network profile="dev":
    def main [profile: string] {
        let vars = (^just _state $profile | from json).env
        let exists = (^podman network exists $vars.GWA_NETWORK | complete)
        if $exists.exit_code == 0 {
            let owner = (^podman network inspect $vars.GWA_NETWORK | from json | first | get labels.gwa_project?)
            if $owner != $vars.GWA_PROJECT { error make {msg: "refusing unowned network"} }
        } else if $exists.exit_code == 1 {
            let created = (^podman network create --label $"gwa_project=($vars.GWA_PROJECT)" $vars.GWA_NETWORK | complete)
            if $created.exit_code != 0 { error make {msg: $created.stderr} }
        } else { error make {msg: $exists.stderr} }
    }

# Protect predictable pod/container names before Compose can reuse or remove them.
[private]
[script]
_ownership profile unit:
    def main [profile: string, unit: string] {
        if $unit not-in [db engine] { error make {msg: "unknown unit"} }
        let vars = (^just _state $profile | from json).env
        let name = $"($vars.GWA_PROJECT)-($unit)"
        for kind in [pod container] {
            let target = if $kind == pod {$"($name)-pod"} else {$name}
            let exists = (^podman $kind exists $target | complete)
            if $exists.exit_code == 0 {
                let item = (^podman $kind inspect $target | from json | first)
                let owner = if $kind == pod {$item.Labels.gwa_project?} else {$item.Config.Labels | get -o 'io.podman.compose.project'}
                let expected = if $kind == pod {$vars.GWA_PROJECT} else {$name}
                if $owner != $expected { error make {msg: $"refusing unowned ($kind) ($target)"} }
            } else if $exists.exit_code != 1 { error make {msg: $exists.stderr} }
        }
    }

[private]
[script]
_up profile="dev" unit="db":
    def main [profile: string, unit: string] {
        ^just _ownership $profile $unit
        ^just _volumes $profile
        ^just _network $profile
        ^just _compose $profile $unit up -d --no-build $unit
    }

[private]
[script]
_down profile="dev":
    def main [profile: string] {
        let vars = (^just _state $profile | from json).env
        mut failures = []
        for unit in [engine db] {
            let ownership = (^just _ownership $profile $unit | complete)
            if $ownership.exit_code != 0 { $failures = ($failures | append $ownership.stderr); continue }
            let pod = (^podman pod exists $"($vars.GWA_PROJECT)-($unit)-pod" | complete)
            let container = (^podman container exists $"($vars.GWA_PROJECT)-($unit)" | complete)
            if $pod.exit_code == 1 and $container.exit_code == 1 { continue }
            let result = (^just _compose $profile $unit down | complete)
            if $result.exit_code != 0 { $failures = ($failures | append $result.stderr) }
        }
        let exists = (^podman network exists $vars.GWA_NETWORK | complete)
        if $exists.exit_code == 0 {
            let owner = (^podman network inspect $vars.GWA_NETWORK | from json | first | get labels.gwa_project?)
            if $owner != $vars.GWA_PROJECT { $failures = ($failures | append "refusing unowned network") } else {
                let result = (^podman network rm $vars.GWA_NETWORK | complete)
                if $result.exit_code != 0 { $failures = ($failures | append $result.stderr) }
            }
        } else if $exists.exit_code != 1 { $failures = ($failures | append $exists.stderr) }
        if ($failures | is-not-empty) { error make {msg: ($failures | str join (char newline))} }
    }

[private]
[script]
_reset profile="dev" recreate="yes":
    def main [profile: string, recreate: string] {
        let vars = (^just _state $profile | from json).env
        if $profile == prod and ($env.GWA_RESET_PROJECT? | default "") != $vars.GWA_PROJECT { error make {msg: "production reset requires the explicit deploy confirmation"} }
        ^just _down $profile
        # Check all owners before removing any volume; do not create during teardown.
        mut owned = []
        for volume in [$vars.GWA_DB_VOLUME $vars.GWA_ARTIFACT_VOLUME] {
            let exists = (^podman volume exists $volume | complete)
            if $exists.exit_code == 0 {
                let owner = (^podman volume inspect $volume | from json | first | get Labels.gwa_project?)
                if $owner != $vars.GWA_PROJECT { error make {msg: $"refusing unowned volume ($volume)"} }
                $owned = ($owned | append $volume)
            } else if $exists.exit_code != 1 { error make {msg: $exists.stderr} }
        }
        for volume in $owned {
            let result = (^podman volume rm $volume | complete)
            if $result.exit_code != 0 { error make {msg: $result.stderr} }
        }
        if $recreate == yes { ^just _volumes $profile }
    }

[private]
[script]
_ready profile="dev" unit="db":
    def main [profile: string, unit: string] {
        if $unit not-in [db engine] { error make {msg: "unknown unit"} }
        let state = (^just _state $profile | from json)
        let name = $"($state.env.GWA_PROJECT)-($unit)"
        let url = if $unit == db { $"($state.env.GWA_DB_URL)/health" } else { $"($state.env.GWA_HTTP_URL)/ready" }
        let deadline = (date now) + ($state.config.database.readiness_timeout_seconds | into duration --unit sec)
        loop {
            let container = (^podman container inspect $name | from json | first)
            if not $container.State.Running or ($container.State.Health.Status? | default "") == unhealthy {
                ^podman logs --tail 30 $name
                error make {msg: $"container failed before readiness: ($unit)"}
            }
            let remaining = $deadline - (date now)
            if $remaining <= 0sec { error make {msg: $"readiness deadline exceeded: ($unit) ($url)"} }
            let timeout = ([$remaining 2sec] | math min)
            let ready = (try { let reply = (http get --max-time $timeout $url); if $unit == db {true} else {$reply.ready} } catch {false})
            if $ready { return }
            sleep ([$remaining ($state.config.database.readiness_delay_ms | into duration --unit ms)] | math min)
        }
    }

[private]
[script]
_sql file project params="{}":
    def main [file: string, project: string, params: string] {
        let vars = (open $".state/($project).json").env
        mut body = (open --raw $file)
        let values = ($params | from json)
        for key in ($values | columns) {
            let value = ($values | get $key)
            let rendered = if ($key | str ends-with '_IDENT') {
                if $value !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' { error make {msg: "unsafe SQL identifier"} }
                $value
            } else if $key == BODY { $value } else { $value | to json --raw }
            $body = ($body | str replace --all $"__($key)__" $rendered)
        }
        if $body =~ '__[A-Z_]+__' { error make {msg: "unresolved SQL placeholders"} }
        let auth = ($"($vars.GWA_DB_USER):($vars.GWA_DB_PASSWORD)" | encode base64)
        let reply = (http post --max-time 30sec --headers {Authorization: $"Basic ($auth)", Accept: application/json, surreal-ns: $vars.GWA_DB_NS, surreal-db: $vars.GWA_DB_NAME} --content-type text/plain $"($vars.GWA_DB_URL)/sql" $body)
        let failures = ($reply | where status != OK)
        if ($failures | is-not-empty) { error make {msg: ($failures | to json --raw)} }
        $reply | to json --raw | print
    }
