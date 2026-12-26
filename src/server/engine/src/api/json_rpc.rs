use crate::shared::{context::Context, database::Caller, error::Fault};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::time::Instant;

/// Requests accepted in one JSON-RPC batch.
const MAX_BATCH: usize = 32;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    jsonrpc: String,
    method: String,
    #[serde(default)]
    params: Value,
    #[serde(default)]
    id: Value,
}
fn error(id: Value, code: i32, message: &str, data: Option<&Fault>) -> Value {
    let mut value = json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}});
    if let Some(data) = data {
        value["error"]["data"] = serde_json::to_value(data).expect("fault serialization");
    }
    value
}
async fn one(context: &Context, caller: &Caller, value: Value, deadline: Instant) -> Option<Value> {
    let notification = value.is_object() && value.get("id").is_none();
    let id = value.get("id").cloned().unwrap_or(Value::Null);
    let request: Request = match serde_json::from_value(value) {
        Ok(v) => v,
        Err(_) => return Some(error(id, -32600, "Invalid Request", None)),
    };
    if request.jsonrpc != "2.0"
        || !(request.id.is_null() || request.id.is_number() || request.id.is_string())
    {
        return Some(error(Value::Null, -32600, "Invalid Request", None));
    }
    let timeout = || Err(Fault::new("timeout", "operation timed out"));
    let result = if Instant::now() >= deadline {
        timeout()
    } else {
        tokio::time::timeout_at(
            deadline,
            context.invoke_as(caller, &request.method, request.params),
        )
        .await
        .unwrap_or_else(|_| timeout())
    };
    if notification {
        return None;
    }
    Some(match result {
        Ok(value) => json!({"jsonrpc":"2.0","id":request.id,"result":value}),
        Err(fault) => error(
            request.id,
            match fault.code {
                "not_found" => -32601,
                "invalid" => -32602,
                _ => -32000,
            },
            &fault.message,
            Some(&fault),
        ),
    })
}
pub async fn dispatch_as(context: &Context, caller: &Caller, bytes: &[u8]) -> Option<Value> {
    let value: Value = match serde_json::from_slice(bytes) {
        Ok(v) => v,
        Err(_) => return Some(error(Value::Null, -32700, "Parse error", None)),
    };
    // One deadline for the whole message: a batch gets no more time than a single request.
    let deadline =
        Instant::now() + Duration::from_secs(context.config.server.operation_timeout_seconds);
    if let Value::Array(values) = value {
        if values.len() > MAX_BATCH {
            let message = format!("batch exceeds {MAX_BATCH} requests");
            return Some(error(Value::Null, -32600, &message, None));
        }
        if values.is_empty() {
            return Some(error(Value::Null, -32600, "Invalid Request", None));
        }
        let mut replies = Vec::new();
        for value in values {
            if let Some(reply) = one(context, caller, value, deadline).await {
                replies.push(reply);
            }
        }
        if replies.is_empty() {
            None
        } else {
            Some(Value::Array(replies))
        }
    } else {
        one(context, caller, value, deadline).await
    }
}

#[cfg(test)]
pub async fn dispatch(context: &Context, bytes: &[u8]) -> Option<Value> {
    dispatch_as(context, &Caller::Machine, bytes).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::Arc, time::Duration};
    use tokio_util::sync::CancellationToken;
    #[tokio::test]
    async fn explicit_null_id_is_a_request() {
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
        let context = Context::new(config, registry, queue, cancellation, "test".into());
        let reply = dispatch(
            &context,
            br#"{"jsonrpc":"2.0","id":null,"method":"missing"}"#,
        )
        .await
        .unwrap();
        assert_eq!(reply["id"], Value::Null);
        assert_eq!(reply["error"]["code"], -32601);
        assert!(
            dispatch(&context, br#"{"jsonrpc":"2.0","method":"missing"}"#)
                .await
                .is_none()
        );

        let batch = |size: usize| {
            serde_json::to_vec(&vec![
                json!({"jsonrpc":"2.0","id":1,"method":"missing"});
                size
            ])
            .unwrap()
        };
        let full = dispatch(&context, &batch(MAX_BATCH)).await.unwrap();
        assert_eq!(full.as_array().unwrap().len(), MAX_BATCH);
        let refused = dispatch(&context, &batch(MAX_BATCH + 1)).await.unwrap();
        assert_eq!(refused["error"]["code"], -32600);

        let late = one(
            &context,
            &Caller::Machine,
            json!({"jsonrpc":"2.0","id":7,"method":"missing"}),
            Instant::now(),
        )
        .await
        .unwrap();
        assert_eq!(late["id"], 7);
        assert_eq!(late["error"]["data"]["code"], "timeout");
    }
}
