use super::{
    attempts::Attempts,
    config::{Config, Database},
    error::Fault,
};
use serde_json::{Map, Value, json};
use std::{sync::Arc, time::Duration};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Caller {
    Machine,
    Record { actor: String, token: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthScope {
    /// Only the private machine token (`GWA_API_TOKEN`) may invoke this operation.
    MachineOnly,
    /// Either the machine token or a verified SurrealDB record session JWT may invoke this operation.
    Authenticated,
}

#[derive(Clone)]
pub struct DatabaseClient {
    config: Database,
    client: reqwest::Client,
    timeout: Duration,
    attempts: Arc<Attempts>,
}

impl DatabaseClient {
    /// The client for `[database]`, or `None` when the engine runs without one.
    pub fn from_config(config: &Config) -> Option<Self> {
        let timeout = Duration::from_secs(config.server.operation_timeout_seconds.max(1));
        let client = reqwest::Client::builder()
            .timeout(timeout)
            .build()
            .expect("HTTP client");
        config.database.clone().map(|config| Self {
            config,
            client,
            timeout,
            attempts: Arc::default(),
        })
    }

    fn password(&self) -> Result<String, Fault> {
        std::env::var(&self.config.password_env)
            .ok()
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| {
                Fault::new(
                    "busy",
                    format!(
                        "missing database credential environment: {}",
                        self.config.password_env
                    ),
                )
            })
    }

    pub async fn query(&self, sql: &str, vars: Value) -> Result<Value, Fault> {
        self.query_with(sql, vars, None).await
    }

    pub async fn query_with(
        &self,
        sql: &str,
        vars: Value,
        token: Option<&str>,
    ) -> Result<Value, Fault> {
        let mut request = self
            .client
            .post(format!("{}/rpc", self.config.url.trim_end_matches('/')))
            .header("Accept", "application/json")
            .header("surreal-ns", &self.config.namespace)
            .header("surreal-db", &self.config.database)
            .json(&json!({
                "id": 1,
                "method": "query",
                "params": [sql, vars],
            }));

        request = if let Some(token) = token {
            request.bearer_auth(token)
        } else {
            request.basic_auth(&self.config.user, Some(self.password()?))
        };

        let response = request.send().await.map_err(|error| {
            if error.is_timeout() {
                Fault::new("timeout", "database timeout")
            } else {
                Fault::new("busy", "database unavailable")
            }
        })?;

        // Check HTTP status BEFORE JSON deserialization: SurrealDB returns plain-text 401/403
        // on expired or revoked record tokens, and non-JSON bodies on 400/413/502/503.
        let status = response.status();
        if matches!(
            status,
            reqwest::StatusCode::UNAUTHORIZED | reqwest::StatusCode::FORBIDDEN
        ) {
            return Err(Fault::new("unauthorized", "session is invalid or expired"));
        }
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            if let Ok(parsed) = serde_json::from_str::<Value>(&body)
                && let Some(error) = parsed.get("error").or_else(|| parsed.get("details"))
            {
                return Err(classify_db_fault(&error.to_string()));
            }
            return Err(match status {
                reqwest::StatusCode::BAD_REQUEST | reqwest::StatusCode::PAYLOAD_TOO_LARGE => {
                    Fault::invalid("invalid database request")
                }
                _ => Fault::new("busy", "database unavailable"),
            });
        }

        let value: Value = response.json().await.map_err(Fault::internal)?;
        if let Some(error) = value.get("error") {
            return Err(classify_db_fault(&error.to_string()));
        }

        let rows = value["result"]
            .as_array()
            .ok_or_else(|| Fault::new("busy", "invalid database response"))?;

        // In multi-statement transactions, skip cascade rows ("not executed" / "not successful")
        // first so the root-cause statement failure (conflict/assertion/permission) is reported.
        if let Some(root_failure) = rows.iter().find(|row| {
            row["status"] != "OK" && {
                let msg = row["result"].as_str().unwrap_or("");
                !msg.contains("not executed") && !msg.contains("not successful")
            }
        }) {
            let detail = root_failure["result"]
                .as_str()
                .unwrap_or("database failure");
            return Err(classify_db_fault(detail));
        }

        let mut result = Value::Null;
        for row in rows {
            if row["status"] != "OK" {
                let detail = row["result"].as_str().unwrap_or("database failure");
                return Err(classify_db_fault(detail));
            }
            if !row["result"].is_null() {
                result = row["result"].clone();
            }
        }
        Ok(result)
    }

    pub async fn check(&self) -> Result<(), Fault> {
        let value = self.query("RETURN true;", json!({})).await?;
        if value.as_bool() == Some(true) {
            Ok(())
        } else {
            Err(Fault::new("busy", "database readiness probe failed"))
        }
    }

    /// Validates a SurrealDB record token and returns its record ID (e.g. `account:...`).
    pub async fn actor(&self, token: Option<&str>) -> Result<String, Fault> {
        let value = self.record(token, "{ actor: $actor }").await?;
        Ok(value["actor"].as_str().unwrap_or_default().to_owned())
    }

    /// Resolves the authenticated record session in a single `/rpc` round-trip with explicit
    /// `OMIT pass` defense-in-depth alongside SurrealQL field permissions.
    pub async fn session(&self, token: Option<&str>) -> Result<Value, Fault> {
        self.record(
            token,
            "{ actor: $actor, account: (SELECT * OMIT pass FROM ONLY $auth.id) }",
        )
        .await
    }

    /// The one check of a record token: evaluates `returning`, which must include `actor: $actor`.
    /// Root / namespace / machine tokens are rejected because `$auth.id` is `NONE`.
    async fn record(&self, token: Option<&str>, returning: &str) -> Result<Value, Fault> {
        let token = token
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| Fault::new("unauthorized", "authentication required"))?;
        // Anything else is refused here, without asking the database.
        if !is_jwt(token) {
            return Err(Fault::new("unauthorized", "session is invalid or expired"));
        }
        let table = &self.config.access;
        let value = self
            .query_with(
                &format!(
                    "LET $actor = IF $auth.id != NONE AND record::tb($auth.id) = $tb {{ <string>$auth.id }} ELSE {{ THROW 'UNAUTHENTICATED' }}; RETURN {returning};"
                ),
                json!({ "tb": table }),
                Some(token),
            )
            .await?;
        let prefix = format!("{table}:");
        if value["actor"]
            .as_str()
            .is_none_or(|actor| !actor.starts_with(&prefix))
        {
            return Err(Fault::new("unauthorized", "record session required"));
        }
        Ok(value)
    }

    /// Proxies SurrealDB record `signin` / `signup` without exposing `/rpc` or `/signin` directly.
    /// Rejects caller-supplied scope/system keys (`ns`, `db`, `ac`, `sc`, `user`) and non-allowlisted
    /// fields to prevent privilege escalation or mass-assignment, injects configured NS/DB/AC,
    /// and verifies the returned JWT.
    pub async fn authenticate_record(&self, mode: &str, payload: Value) -> Result<Value, Fault> {
        if !matches!(mode, "signin" | "signup") {
            return Err(Fault::invalid("unknown auth mode"));
        }
        let Some(input) = payload.as_object() else {
            return Err(Fault::invalid("credentials must be a JSON object"));
        };

        let mut body = Map::new();
        for (key, value) in input {
            let lower = key.to_ascii_lowercase();
            if matches!(lower.as_str(), "ns" | "db" | "ac" | "sc" | "user") {
                return Err(Fault::invalid("reserved auth field not allowed"));
            }
            if lower == "password" {
                if input.keys().any(|other| other.eq_ignore_ascii_case("pass")) {
                    return Err(Fault::invalid("provide either password or pass, not both"));
                }
                body.insert("pass".into(), value.clone());
            } else if lower == "email" || lower == "pass" {
                body.insert(lower, value.clone());
            } else if mode == "signup"
                && self
                    .config
                    .signup_fields
                    .iter()
                    .any(|allowed| allowed == key)
            {
                body.insert(key.clone(), value.clone());
            } else {
                return Err(Fault::invalid(format!("unexpected auth field: {key}")));
            }
        }

        let email = body
            .get("email")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_owned();
        let pass_empty = body
            .get("pass")
            .and_then(Value::as_str)
            .unwrap_or("")
            .is_empty();
        if email.is_empty() || pass_empty {
            return Err(Fault::invalid("email and password are required"));
        }

        body.insert("NS".into(), json!(self.config.namespace));
        body.insert("DB".into(), json!(self.config.database));
        body.insert("AC".into(), json!(self.config.access));

        if mode == "signup" {
            return self.exchange(mode, &email, body).await;
        }
        self.attempts.begin(&email)?;
        let result = self.exchange(mode, &email, body).await;
        self.attempts.finish(&email, &result);
        result
    }

    /// Sends prepared credentials to SurrealDB and verifies the returned JWT.
    async fn exchange(
        &self,
        mode: &str,
        email: &str,
        body: Map<String, Value>,
    ) -> Result<Value, Fault> {
        let _slot = self.attempts.slot(self.timeout).await?;

        let response = self
            .client
            .post(format!("{}/{mode}", self.config.url.trim_end_matches('/')))
            .header("Accept", "application/json")
            .json(&Value::Object(body))
            .send()
            .await
            .map_err(|error| {
                if error.is_timeout() {
                    Fault::new("timeout", "database timeout")
                } else {
                    Fault::new("busy", "database unavailable")
                }
            })?;

        let status = response.status();
        let value: Value = response
            .json()
            .await
            .unwrap_or_else(|_| json!({ "details": "authentication failed" }));
        let details = value["description"]
            .as_str()
            .or_else(|| value["information"].as_str())
            .or_else(|| value["details"].as_str())
            .unwrap_or("authentication failed");
        let combined = format!(
            "{} {} {}",
            value["details"].as_str().unwrap_or(""),
            value["description"].as_str().unwrap_or(""),
            value["information"].as_str().unwrap_or(""),
        )
        .to_ascii_lowercase();

        if !status.is_success() {
            if combined.contains("already contains") || combined.contains("duplicate") {
                return Err(Fault::new("conflict", "account already exists"));
            }
            if combined.contains("validation")
                || combined.contains("parse")
                || combined.contains("value")
                || combined.contains("assert")
                || combined.contains("conform")
            {
                return Err(Fault::invalid(details));
            }
            // SurrealDB answers a duplicate email with a generic 400 or 403: look the account up to
            // tell 409 apart from a plain refusal.
            if mode == "signup"
                && matches!(
                    status,
                    reqwest::StatusCode::BAD_REQUEST | reqwest::StatusCode::FORBIDDEN
                )
            {
                if let Ok(existing) = self
                    .query(
                        "RETURN array::len(SELECT id FROM type::table($tb) WHERE email = $email) > 0;",
                        json!({ "tb": &self.config.access, "email": email }),
                    )
                    .await
                    && existing.as_bool() == Some(true)
                {
                    return Err(Fault::new("conflict", "account already exists"));
                }
                if status == reqwest::StatusCode::BAD_REQUEST {
                    return Err(Fault::invalid(details));
                }
            }
            return Err(Fault::new("unauthorized", "invalid credentials"));
        }

        let token = value["token"]
            .as_str()
            .or_else(|| value["access"].as_str())
            .filter(|value| !value.is_empty())
            .ok_or_else(|| Fault::new("unauthorized", "authentication token absent"))?;
        let actor = self.actor(Some(token)).await?;
        Ok(json!({
            "access": token,
            "actor": actor,
        }))
    }
}

/// Three nonempty base64url segments. This checks the shape only: SurrealDB verifies the signature.
fn is_jwt(token: &str) -> bool {
    token.split('.').count() == 3
        && token.split('.').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
}

fn classify_db_fault(detail: &str) -> Fault {
    let lower = detail.to_ascii_lowercase();
    if lower.contains("unauthenticated") || (lower.contains("auth") && lower.contains("token")) {
        Fault::new("unauthorized", "session is invalid or expired")
    } else if lower.contains("already contains") || lower.contains("duplicate") {
        Fault::new("conflict", "record already exists")
    } else if lower.contains("permission") || lower.contains("not allowed") {
        Fault::new("forbidden", "operation not permitted")
    } else if lower.contains("assert") || lower.contains("check") || lower.contains("conform") {
        Fault::invalid(detail)
    } else {
        Fault::internal(detail)
    }
}
