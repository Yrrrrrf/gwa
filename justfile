set shell := ["nu", "-c"]
set dotenv-load

mod client 'src/client/web/justfile'
mod server 'src/server/justfile'

import 'scripts/_shared.just'
import 'scripts/dev.just'
import 'scripts/check.just'
import 'scripts/test.just'
import 'scripts/deploy.just'
