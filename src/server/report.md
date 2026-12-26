# GWA server capability report

**17 December 2026 · Server only · Working tree review**

**Ready for a technical demo.** The strongest demo is to submit a report as a
background job, check its status over a different protocol, then download the
generated file. That demonstrates the shared engine, authentication, worker
and storage in one flow.

**The main gap for a multi-user product is identity and persistence.** SurrealDB
starts with the stack and has its own record permissions. The Rust engine has
no database connection and authenticates callers with one shared token.
A successful readiness probe says the engine is running. It cannot establish
that an application can read or write its records.

## How to read the scores

These are engineering estimates of feature completeness for a reusable
application server. They are separate from test coverage, uptime and estimates
of work remaining. Each row stands on its own. Optional features such as PDF
and SMS do not lower the score of the underlying engine.

| Estimate | Meaning |
| --- | --- |
| 0% | No implementation of this capability |
| 10–30% | Some supporting pieces exist, but the intended workflow is incomplete |
| 40–60% | A useful subset works, with major gaps |
| 70–90% | The main workflow works and has test coverage, with the listed limitations |
| 100% | The agreed scope and its operational requirements have been verified on the target |

## API and engine

| Capability | Estimate | What works today | What would improve it |
| --- | ---: | --- | --- |
| [Operation registry](engine/src/service/registry.rs) | 90% | Shared dispatch, optional services and duplicate-name rejection | Expose operation descriptions, input types and output types alongside names |
| [HTTP](engine/src/api/http.rs) | 80% | Axum routes, probes, authenticated operation calls, CORS, body limits and artifact downloads | Add an API specification, request IDs and consistent errors for malformed requests |
| [JSON-RPC](engine/src/api/json_rpc.rs) | 80% | Requests, notifications, bounded batches with one deadline, parse errors and method errors over HTTP and WebSocket | Operations in a batch run sequentially. |
| [WebSocket RPC](engine/src/api/websocket.rs) | 70% | Origin checks, first-message authentication, JSON-RPC, ping/pong and graceful close | Add idle deadlines, connection limits and slow-consumer tests |
| Live event subscriptions | 0% | Clients can initiate RPC calls over open sockets | Add subscriptions, scoped broadcasts and reconnect behavior if an app needs live updates |
| [gRPC](engine/src/api/grpc.rs) | 60% | Tonic exposes one authenticated unary method, `Capabilities.Invoke`, with status mapping | Payloads and results are JSON strings. Add typed methods or streaming when a consumer needs them. |
| [Protobuf contracts](contracts/) | 70% | Rust types generated from notify, report and system messages | Associate each operation name with its request and result types. Add compatibility checks. |
| [Validation and faults](engine/src/shared/error.rs) | 75% | Typed decoding, required fields, shared error codes, operation deadlines and masked internal errors | Add field-specific error details and consistent validation across transports |
| API documentation and discovery | 25% | Authenticated callers can list operation names and inspect source contracts | Publish executable examples and a machine-readable catalog |

The four protocols reach the same [execution context](engine/src/shared/context.rs).
With both built-in services enabled, **four operations** are available.
Adding a transport would expose the same four operations through another protocol.

## Services, documents and jobs

| Capability | Estimate | What works today | What would improve it |
| --- | ---: | --- | --- |
| [File notifications](engine/src/service/notify/provider.rs) | 85% | The default provider writes a JSON file and returns a receipt | Add retention, inspection and cleanup of old files |
| Outbound webhooks | 55% | Configurable JSON POST with a timeout, redirects disabled and a generated idempotency key | Require an explicit 2xx response, sign requests and preserve a stable key across retries |
| Email delivery | 0% | The notification request already has recipient, subject and body fields | Implement SMTP or an email API provider. Verify delivery in a test mailbox. |
| SMS and push delivery | 0% | No provider for either channel | Add only the channels a product needs |
| [Text and HTML reports](engine/src/service/files/renderer.rs) | 80% | Generates TXT and escaped HTML with title, content, MIME type and byte count | Add reusable layouts, structured tables and larger-document tests |
| PDF generation | 0% | The renderer accepts only `text` and `html` | Add a PDF renderer, update the download allowlist and verify the output with a PDF reader |
| CSV and spreadsheet exports | 0% | No structured export format | Start with CSV for tabular data. Add XLSX only when formatting or multiple sheets matter. |
| [Artifact downloads](engine/src/api/http.rs) | 65% | Authenticated UUID-based downloads, allowed extensions, attachment headers and persistent volume | Add ownership checks, expiry, quotas and streaming for large files |
| File uploads | 0% | Storage currently holds server-generated outputs | Define upload limits, ownership and content validation before accepting user files |
| [Background jobs](engine/src/worker/runner.rs) | 65% | Bounded queue, job IDs, status, results, failure reporting and shutdown draining | A single worker executes one job at a time. Add cancellation, progress and controlled concurrency as needed. |
| Durable jobs and retries | 0% | Job status and queued work live in memory | Persist jobs, recover interrupted work and define retry and duplicate-delivery policies |
| Scheduled tasks | 0% | Jobs start on explicit request | Add scheduling when recurring reports or cleanup require it |

**A notification receipt is not proof of email delivery.** With the default
provider, it confirms a local file write. The webhook provider can hand a request
to an external service, but GWA does not track delivery to a recipient.

## Database, identity and access

| Capability | Estimate | What works today | What would improve it |
| --- | ---: | --- | --- |
| [SurrealDB lifecycle](scripts/deploy.just) | 90% | Private database, persistent storage, baseline, checksummed migrations, locking and profile-specific seeds | Rehearse recovery from interrupted migrations and test upgrades against restored backups |
| [Example data model](db/definitions/) | 80% | Accounts, items, ownership relations, field checks, indexes, events and record permissions | Exercise the same ownership rules through a real engine operation |
| [Database record authentication](db/definitions/access/account.surql) | 60% | SurrealDB defines signup, signin, Argon2 password hashing and token/session lifetimes | Establish how the engine will authenticate users and propagate identity to database queries |
| Engine-to-database connection | 0% | Lifecycle scripts execute SQL independently of the engine | Introduce scoped database access with timeouts and failure handling |
| Persistent application CRUD | 0% | The example schema exists in SurrealDB | Expose one complete resource through the registry, including cross-user isolation tests |
| Machine authentication | 70% | Shared bearer token for protected HTTP and gRPC calls, first-frame token for WebSockets | Add scoped credentials, independent revocation and rotation |
| User login and sessions in the engine | 0% | No engine signup, login, refresh, logout or current-user operation | Implement the session lifecycle and expiry tests before exposing protected operations to users |
| Per-user authorization | 0% | The engine distinguishes valid and invalid machine tokens | Carry caller identity into operations, jobs and artifact access. Test denial across users. |
| Rate limits and abuse controls | 20% | Body, message and batch limits, timeouts, a bounded worker queue, and a limit on wrong passwords per email and simultaneous sign-ins | Add request budgets per visitor in the web proxy, which sees real addresses, and connection caps |

## Operations and deployment

| Capability | Estimate | What works today | What would improve it |
| --- | ---: | --- | --- |
| [Configuration and isolation](scripts/_shared.just) | 90% | Shared product manifest, profile resolution, project-specific resources and ownership checks | Add an explicit procedure for renaming a product while preserving its volumes |
| [Rootless Podman](compose.yaml) | 85% | Separate DB and engine pods, internal network, health checks and persistent volumes | Verify upgrades of existing volumes and restart behavior after host reboot |
| [Health and readiness](engine/src/main.rs) | 60% | Public liveness and engine readiness. The foreground runner monitors both workloads. | Add dependency checks when a registered operation requires the DB |
| [Logging](engine/src/shared/telemetry.rs) | 60% | Development logs, production JSON, HTTP tracing and internal error logging | Correlate request IDs, operations, jobs and provider receipts |
| Metrics and alerts | 0% | No server metrics endpoint or alert rules | Track error rate, latency, queue depth, delivery failures and disk usage |
| [Automated verification](scripts/check.just) | 85% | Rust unit tests, live Podman consumers, Hurl, Deno, contract checks, lint, types and dependency audits | Add soak tests, resource measurements on ARM64 and recovery drills |
| Production deployment | 50% | Source bundle, target-side builds, migration policy, restart policy and readiness checks | Validate the Pi lifecycle, reduce downtime and provide a tested rollback procedure |
| Backup and restore automation | 0% | Named volumes retain data through normal stops | Back up database and artifacts separately. Restore into a fresh project and verify both. |

## A five-minute server demo

Run `just run` from `src/server/` with the default development manifest.
Use a trusted local API tool with the development bearer token for protected
requests. The examples below use direct engine routes. Through a gateway,
prepend `/api` once.

| Step | Request | Observable result |
| --- | --- | --- |
| 1 | `GET /health`, then `GET /ready` | The engine reports liveness and readiness |
| 2 | `GET /operations` | The default registry lists `notify.send`, `report.generate`, `system.enqueue` and `system.job` |
| 3 | `POST /operations/system/enqueue` with the body below | The response contains a job ID |
| 4 | `POST /rpc` with the returned job ID | Poll until the state is `succeeded` or `failed`. On success, parse `result_json` for the artifact ID. |
| 5 | `GET /artifacts/<artifact_id>` | Download the HTML file. Repeat without the token to demonstrate access denial. |

**Enqueue a report**

```json
{
  "operation": "report.generate",
  "payload_json": "{\"title\":\"Server demo\",\"content\":\"Generated in a background job.\",\"format\":\"html\"}"
}
```

**Check the job through JSON-RPC**

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "system.job",
  "params": { "job_id": "<returned job ID>" }
}
```

The generated file survives an ordinary restart. The in-memory job record
disappears, so save the artifact ID before restarting.

## What to build next

| Priority | Addition | Acceptance test |
| --- | --- | --- |
| 1 | **PDF reports** for the next demo | Generate a two-page PDF with Unicode text, download it through the protected endpoint and verify its contents and page count. |
| 2 | **Email provider** for useful notifications | Deliver a message to a test mailbox, record the provider response and demonstrate an observable failure for a rejected recipient. |
| 3 | **User identity and one persistent resource** before a multi-user launch | Two accounts create items. Each sees only its own records, jobs and artifacts, including after an engine restart for persistent data. |
| 4 | **Reliable delivery and recovery** before depending on background work | Restart mid-job, recover without duplicate delivery, then restore a database and artifact backup into a clean project. |

PDF and email can reuse the existing operations and provider boundaries.
For a product that needs real users immediately, prioritize identity and
persistent data first.

## Evidence and limits

The demo above ran against an isolated local Podman engine using the JSON
examples exactly as written apart from the returned job ID. Both probes and
all four operations appeared as expected. The job succeeded, the downloaded
HTML contained the requested text, and the unauthenticated download returned
HTTP 401. This check used no database connection.

This assessment uses the current source, [API tests](tests/engine/api/),
[service tests](tests/engine/service/), [worker tests](tests/engine/worker/),
[database tests](tests/db/) and [script tests](tests/scripts/). The preceding
local server CI run passed 9 Rust unit tests, 9 integration tests, 14 contract
and script tests, and 23 HTTP requests across 8 Hurl files. These results
describe local behavior. Live ARM64 deployment and reboot recovery remain
unverified.

The [12 December review](report-2026-12-12.md) covers an older revision of
the full template. Its findings are historical. See the [server guide](README.md)
for operating instructions and the [roadmap](../../NEXT.md) for planned work.
