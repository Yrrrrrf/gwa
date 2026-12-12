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
fn authorize(context: &Context, headers: &HeaderMap) -> Result<(), Fault> {
    context.bearer(
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok()),
    )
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
    let ready = context.ready.get();
    (
        if ready {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        Json(json!({"ready":ready})),
    )
}
async fn list(
    State(context): State<Arc<Context>>,
    headers: HeaderMap,
) -> Result<Json<Value>, Fault> {
    authorize(&context, &headers)?;
    Ok(Json(json!({"operations":context.names()})))
}
async fn invoke(
    State(context): State<Arc<Context>>,
    Path((service, operation)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, Fault> {
    authorize(&context, &headers)?;
    let payload = serde_json::from_slice(&body).map_err(|e| Fault::invalid(e.to_string()))?;
    Ok(Json(
        context
            .invoke(&format!("{service}.{operation}"), payload)
            .await?,
    ))
}
async fn rpc(
    State(context): State<Arc<Context>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, Fault> {
    authorize(&context, &headers)?;
    Ok(match super::json_rpc::dispatch(&context, &body).await {
        Some(reply) => Json(reply).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    })
}
async fn artifact(
    State(context): State<Arc<Context>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, Fault> {
    authorize(&context, &headers)?;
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
}
