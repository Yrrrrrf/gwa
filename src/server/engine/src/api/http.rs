use crate::shared::{context::Context, error::Fault};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use std::sync::Arc;
fn authorize_machine(context: &Context, headers: &HeaderMap) -> Result<(), Fault> {
    context.bearer(
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok()),
    )
}
async fn authenticate(
    context: &Context,
    headers: &HeaderMap,
) -> Result<crate::shared::database::Caller, Fault> {
    context
        .authenticate_bearer(
            headers
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok()),
        )
        .await
}
async fn cors(State(context): State<Arc<Context>>, request: Request, next: Next) -> Response {
    let allowed_origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .filter(|origin| context.config.allows_origin(origin))
        .and_then(|origin| HeaderValue::from_str(origin).ok());

    let is_preflight = request.method() == Method::OPTIONS
        && request
            .headers()
            .contains_key(header::ACCESS_CONTROL_REQUEST_METHOD);

    if is_preflight {
        let Some(origin) = allowed_origin else {
            return StatusCode::FORBIDDEN.into_response();
        };
        let mut response = StatusCode::NO_CONTENT.into_response();
        let headers = response.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, PUT, OPTIONS"),
        );
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("authorization, content-type"),
        );
        headers.insert(
            header::ACCESS_CONTROL_MAX_AGE,
            HeaderValue::from_static("600"),
        );
        headers.insert(
            header::VARY,
            HeaderValue::from_static(
                "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
            ),
        );
        return response;
    }

    let mut response = next.run(request).await;
    if let Some(origin) = allowed_origin {
        let headers = response.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    }
    response
}
// No route starts with /api: in front of the server, the client's proxy (Vite in dev, serve.ts in
// production) owns /api/* and removes that prefix, so /api/operations reaches /operations here.
pub fn router(context: Arc<Context>) -> Router {
    let limit = context.config.server.max_body_bytes;
    Router::new()
        .route("/health", get(|| async { Json(json!({"alive":true})) }))
        .route("/ready", get(ready))
        .route("/auth/signup", post(signup))
        .route("/auth/signin", post(signin))
        .route("/auth/session", get(session))
        .route("/operations", get(list))
        .route("/operations/{service}/{operation}", post(invoke))
        .route("/rpc", post(rpc))
        .route("/ws", get(super::websocket::upgrade))
        .route("/artifacts/{id}", get(artifact))
        .layer(DefaultBodyLimit::max(limit))
        .layer(tower_http::trace::TraceLayer::new_for_http())
        .layer(middleware::from_fn_with_state(context.clone(), cors))
        .with_state(context)
}
async fn ready(State(context): State<Arc<Context>>) -> impl IntoResponse {
    let ready = context.is_ready().await;
    (
        if ready {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        Json(json!({"ready":ready})),
    )
}
async fn signup(State(context): State<Arc<Context>>, body: Bytes) -> Result<Json<Value>, Fault> {
    credentials(&context, "signup", &body).await
}
async fn signin(State(context): State<Arc<Context>>, body: Bytes) -> Result<Json<Value>, Fault> {
    credentials(&context, "signin", &body).await
}
async fn credentials(context: &Context, mode: &str, body: &[u8]) -> Result<Json<Value>, Fault> {
    let payload = serde_json::from_slice(body).map_err(|e| Fault::invalid(e.to_string()))?;
    let result = context
        .require_database()?
        .authenticate_record(mode, payload)
        .await?;
    Ok(Json(result))
}
async fn session(
    State(context): State<Arc<Context>>,
    headers: HeaderMap,
) -> Result<Json<Value>, Fault> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    let result = context.require_database()?.session(token).await?;
    Ok(Json(result))
}
async fn list(
    State(context): State<Arc<Context>>,
    headers: HeaderMap,
) -> Result<Json<Value>, Fault> {
    let caller = authenticate(&context, &headers).await?;
    Ok(Json(json!({"operations":context.names_for(&caller)})))
}
async fn invoke(
    State(context): State<Arc<Context>>,
    Path((service, operation)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, Fault> {
    let caller = authenticate(&context, &headers).await?;
    let payload = serde_json::from_slice(&body).map_err(|e| Fault::invalid(e.to_string()))?;
    Ok(Json(
        context
            .invoke_as(&caller, &format!("{service}.{operation}"), payload)
            .await?,
    ))
}
async fn rpc(
    State(context): State<Arc<Context>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, Fault> {
    let caller = authenticate(&context, &headers).await?;
    Ok(
        match super::json_rpc::dispatch_as(&context, &caller, &body).await {
            Some(reply) => Json(reply).into_response(),
            None => StatusCode::NO_CONTENT.into_response(),
        },
    )
}
async fn artifact(
    State(context): State<Arc<Context>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, Fault> {
    authorize_machine(&context, &headers)?;
    let (stem, extension) = id
        .rsplit_once('.')
        .ok_or_else(|| Fault::invalid("invalid artifact name"))?;
    if uuid::Uuid::parse_str(stem).is_err() {
        return Err(Fault::invalid("invalid artifact name"));
    }
    let mime = match extension {
        "txt" => "text/plain; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        _ => return Err(Fault::invalid("invalid artifact extension")),
    };
    let bytes = tokio::fs::read(
        context
            .config
            .server
            .artifacts_dir
            .join("reports")
            .join(&id),
    )
    .await
    .map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            Fault::new("not_found", "artifact not found")
        } else {
            Fault::internal(e)
        }
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, mime.to_owned()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{id}\""),
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        bytes,
    )
        .into_response())
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_util::sync::CancellationToken;

    // The real router on a local socket, spoken to in plain HTTP/1.1: status line and body.
    async fn request(
        addr: std::net::SocketAddr,
        method: &str,
        path: &str,
        token: bool,
    ) -> (u16, String) {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        let auth = if token {
            "Authorization: Bearer test\r\n"
        } else {
            ""
        };
        let head = format!(
            "{method} {path} HTTP/1.1\r\nHost: test\r\n{auth}Content-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        );
        stream.write_all(head.as_bytes()).await.unwrap();
        let mut reply = String::new();
        stream.read_to_string(&mut reply).await.unwrap();
        let status = reply[9..12].parse().unwrap();
        (
            status,
            reply
                .split("\r\n\r\n")
                .nth(1)
                .unwrap_or_default()
                .to_owned(),
        )
    }

    #[tokio::test]
    async fn operations_live_outside_the_proxys_api_prefix() {
        let config = crate::shared::config::fixture();
        let registry = Arc::new(crate::service::registry(&config).unwrap());
        let cancellation = CancellationToken::new();
        let (queue, _runner) = crate::worker::runner::create(
            1,
            2,
            registry.clone(),
            None,
            Duration::from_secs(1),
            cancellation.clone(),
        );
        let context = Arc::new(Context::new(
            config,
            registry,
            queue,
            cancellation,
            "test".into(),
        ));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router(context)).await.unwrap() });

        assert_eq!(request(addr, "GET", "/health", false).await.0, 200);
        assert_eq!(request(addr, "GET", "/operations", false).await.0, 401);
        let (status, body) = request(addr, "GET", "/operations", true).await;
        assert_eq!(status, 200);
        assert!(body.contains("notify.send"), "{body}");
        // /api/* is the client proxy's (it strips the prefix before forwarding): nothing here answers under it.
        for (method, path) in [
            ("GET", "/api"),
            ("POST", "/api/notify/send"),
            ("GET", "/api/health"),
        ] {
            assert_eq!(
                request(addr, method, path, true).await.0,
                404,
                "{method} {path}"
            );
        }
    }

    #[tokio::test]
    async fn record_auth_proxy_blocks_reserved_fields_and_handles_non_json_401() {
        // Fake SurrealDB HTTP server verifying status-before-JSON on 401/403 and record auth flow.
        let fake_db = Router::new()
            .route(
                "/signup",
                post(|Json(body): Json<Value>| async move {
                    assert_eq!(body["NS"], "gwa");
                    assert_eq!(body["DB"], "main");
                    assert_eq!(body["AC"], "account");
                    assert_eq!(body["pass"], "secret-pass");
                    if body["email"] == "taken@example.test" {
                        return (
                            StatusCode::BAD_REQUEST,
                            Json(json!({"details": "index already contains taken@example.test"})),
                        )
                            .into_response();
                    }
                    Json(json!({"token": "valid.jwt.sig"})).into_response()
                }),
            )
            .route(
                "/signin",
                post(|Json(body): Json<Value>| async move {
                    if body["pass"] != "secret-pass" {
                        return (
                            StatusCode::UNAUTHORIZED,
                            Json(json!({"details": "There was a problem with authentication"})),
                        )
                            .into_response();
                    }
                    Json(json!({"token": "valid.jwt.sig"})).into_response()
                }),
            )
            .route(
                "/rpc",
                post(|headers: HeaderMap, Json(body): Json<Value>| async move {
                    let auth = headers
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("");
                    // Simulate SurrealDB 4.x returning a plain-text (non-JSON) 401 on revoked JWT!
                    if auth == "Bearer revoked.jwt.sig" {
                        return (
                            StatusCode::UNAUTHORIZED,
                            "There was a problem with authentication",
                        )
                            .into_response();
                    }
                    let sql = body["params"][0].as_str().unwrap_or("");
                    if sql.contains("RETURN true") {
                        return Json(json!({"result": [{"status": "OK", "result": true}]}))
                            .into_response();
                    }
                    if auth == "Bearer valid.jwt.sig" {
                        if sql.contains("OMIT pass FROM ONLY $auth.id") {
                            return Json(json!({
                                "result": [
                                    {"status": "OK", "result": "account:alice"},
                                    {
                                        "status": "OK",
                                        "result": {
                                            "actor": "account:alice",
                                            "account": {"id": "account:alice", "email": "alice@example.test"}
                                        }
                                    }
                                ]
                            }))
                            .into_response();
                        }
                        if sql.contains("record::tb($auth.id)") {
                            return Json(
                                json!({"result": [{"status": "OK", "result": {"actor": "account:alice"}}]}),
                            )
                            .into_response();
                        }
                        if sql.contains("CREATE ONLY item") {
                            return Json(json!({
                                "result": [{
                                    "status": "OK",
                                    "result": {"id": "item:1", "owner": "account:alice", "title": "Note"}
                                }]
                            }))
                            .into_response();
                        }
                    }
                    (StatusCode::UNAUTHORIZED, "UNAUTHENTICATED").into_response()
                }),
            );
        let db_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let db_addr = db_listener.local_addr().unwrap();
        let database =
            tokio::spawn(async move { axum::serve(db_listener, fake_db).await.unwrap() });

        // SAFETY: isolated test variable name not read concurrently elsewhere.
        unsafe {
            std::env::set_var("GWA_TEST_DB_PASS", "test-db-password");
        }
        let mut config = crate::shared::config::fixture();
        config.database = Some(crate::shared::config::Database {
            url: format!("http://{db_addr}"),
            namespace: "gwa".into(),
            database: "main".into(),
            access: "account".into(),
            user: "root".into(),
            password_env: "GWA_TEST_DB_PASS".into(),
            signup_fields: vec![],
        });
        let registry = Arc::new(crate::service::registry(&config).unwrap());
        let cancellation = CancellationToken::new();
        let (queue, _runner) = crate::worker::runner::create(
            1,
            2,
            registry.clone(),
            None,
            Duration::from_secs(2),
            cancellation.clone(),
        );
        let context = Arc::new(Context::new(
            config,
            registry,
            queue,
            cancellation,
            "machine-token".into(),
        ));
        context.ready.set(true);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router(context)).await.unwrap() });

        let client = reqwest::Client::new();
        // 1. /ready probes SurrealDB and succeeds
        let ready_res = client
            .get(format!("http://{addr}/ready"))
            .send()
            .await
            .unwrap();
        assert_eq!(ready_res.status(), StatusCode::OK);

        // 2. Reserved keys (`ns`, `db`, `ac`, `sc`, `user`) are rejected with 400 invalid
        for bad_key in ["ns", "DB", "Ac", "sc", "USER"] {
            let res = client
                .post(format!("http://{addr}/auth/signup"))
                .json(&json!({bad_key: "root", "email": "a@b.test", "password": "secret-pass"}))
                .send()
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::BAD_REQUEST, "key {bad_key}");
        }

        // 3. Signup with `password` maps to `pass`, injects NS/DB/AC, and verifies actor
        let signup_res = client
            .post(format!("http://{addr}/auth/signup"))
            .json(&json!({"email": "alice@example.test", "password": "secret-pass"}))
            .send()
            .await
            .unwrap();
        assert_eq!(signup_res.status(), StatusCode::OK);
        let auth_body: Value = signup_res.json().await.unwrap();
        assert_eq!(auth_body["access"], "valid.jwt.sig");
        assert_eq!(auth_body["actor"], "account:alice");

        // 4. Duplicate signup maps to 409 conflict
        let dup_res = client
            .post(format!("http://{addr}/auth/signup"))
            .json(&json!({"email": "taken@example.test", "password": "secret-pass"}))
            .send()
            .await
            .unwrap();
        assert_eq!(dup_res.status(), StatusCode::CONFLICT);

        // 5. Session with valid JWT returns account without `pass`, and record JWT can invoke `item.create`
        //    while machine-only `notify.send` returns 403 forbidden!
        let session_res = client
            .get(format!("http://{addr}/auth/session"))
            .bearer_auth("valid.jwt.sig")
            .send()
            .await
            .unwrap();
        assert_eq!(session_res.status(), StatusCode::OK);
        let session_body: Value = session_res.json().await.unwrap();
        assert_eq!(session_body["actor"], "account:alice");
        assert_eq!(session_body["account"]["email"], "alice@example.test");
        assert!(session_body["account"].get("pass").is_none());

        let create_item_res = client
            .post(format!("http://{addr}/operations/item/create"))
            .bearer_auth("valid.jwt.sig")
            .json(&json!({"title": "Note"}))
            .send()
            .await
            .unwrap();
        assert_eq!(create_item_res.status(), StatusCode::OK);

        let forbidden_machine_res = client
            .post(format!("http://{addr}/operations/notify/send"))
            .bearer_auth("valid.jwt.sig")
            .json(&json!({"recipient": "a@b.test", "subject": "hi", "body": "x"}))
            .send()
            .await
            .unwrap();
        assert_eq!(forbidden_machine_res.status(), StatusCode::FORBIDDEN);

        // 6. Revoked JWT returning non-JSON 401 from SurrealDB yields 401 unauthorized (NOT 500!)
        let revoked_res = client
            .get(format!("http://{addr}/auth/session"))
            .bearer_auth("revoked.jwt.sig")
            .send()
            .await
            .unwrap();
        assert_eq!(revoked_res.status(), StatusCode::UNAUTHORIZED);
        let revoked_body: Value = revoked_res.json().await.unwrap();
        assert_eq!(revoked_body["code"], "unauthorized");

        // 7. Ten wrong passwords close that email, even to the right password, and no other email.
        let signin = |email: &'static str, password: &'static str| {
            client
                .post(format!("http://{addr}/auth/signin"))
                .json(&json!({"email": email, "password": password}))
                .send()
        };
        for _ in 0..10 {
            let wrong = signin("alice@example.test", "guess").await.unwrap();
            assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
        }
        let limited = signin("alice@example.test", "secret-pass").await.unwrap();
        assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);
        let other = signin("bob@example.test", "secret-pass").await.unwrap();
        assert_eq!(other.status(), StatusCode::OK);

        // 8. With the database down, a token that is no JWT is still a 401, a JWT is a 503.
        database.abort();
        let _ = database.await;
        for (token, expected) in [
            ("wrong-machine-token", StatusCode::UNAUTHORIZED),
            ("valid.jwt.sig", StatusCode::SERVICE_UNAVAILABLE),
        ] {
            let res = reqwest::Client::new()
                .get(format!("http://{addr}/operations"))
                .bearer_auth(token)
                .send()
                .await
                .unwrap();
            assert_eq!(res.status(), expected, "{token}");
        }
    }
}
