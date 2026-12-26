use super::{
    config::Config,
    contracts::system::{EnqueueRequest, EnqueueResult, JobRequest},
    database::{Caller, DatabaseClient},
    error::Fault,
    readiness::Readiness,
};
use crate::{
    service::{
        operation::{decode, encode, required},
        registry::Registry,
    },
    worker::runner::Queue,
};
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use tokio_util::sync::CancellationToken;

pub struct Context {
    pub config: Config,
    pub registry: Arc<Registry>,
    pub queue: Queue,
    pub ready: Readiness,
    pub cancellation: CancellationToken,
    pub sessions: tokio_util::task::TaskTracker,
    pub database: Option<DatabaseClient>,
    token: String,
}

impl Context {
    pub fn new(
        config: Config,
        registry: Arc<Registry>,
        queue: Queue,
        cancellation: CancellationToken,
        token: String,
    ) -> Self {
        let database = config
            .database
            .clone()
            .map(|db| DatabaseClient::new(db, config.server.operation_timeout_seconds));
        Self {
            config,
            registry,
            queue,
            ready: Readiness::default(),
            cancellation,
            database,
            token,
            sessions: tokio_util::task::TaskTracker::new(),
        }
    }

    pub fn require_database(&self) -> Result<&DatabaseClient, Fault> {
        self.database
            .as_ref()
            .ok_or_else(|| Fault::new("busy", "database is not configured"))
    }

    pub async fn is_ready(&self) -> bool {
        if !self.ready.get() || self.cancellation.is_cancelled() {
            return false;
        }
        if let Some(db) = &self.database {
            db.check().await.is_ok()
        } else {
            true
        }
    }

    /// Authorize strictly against the private machine token (`GWA_API_TOKEN`).
    pub fn authorize(&self, token: &str) -> Result<(), Fault> {
        if bool::from(token.as_bytes().ct_eq(self.token.as_bytes())) {
            Ok(())
        } else {
            Err(Fault::new("unauthorized", "invalid API token"))
        }
    }

    pub fn bearer(&self, header: Option<&str>) -> Result<(), Fault> {
        self.authorize(header.and_then(|h| h.strip_prefix("Bearer ")).unwrap_or(""))
    }

    /// Authenticate either the machine token (`Caller::Machine`) or a SurrealDB record session
    /// JWT (`Caller::Record`).
    pub async fn authenticate(&self, token: &str) -> Result<Caller, Fault> {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            return Err(Fault::new("unauthorized", "authentication required"));
        }
        if bool::from(trimmed.as_bytes().ct_eq(self.token.as_bytes())) {
            return Ok(Caller::Machine);
        }
        if let Some(db) = &self.database {
            let actor = db.actor(Some(trimmed)).await?;
            return Ok(Caller::Record {
                actor,
                token: trimmed.to_owned(),
            });
        }
        Err(Fault::new("unauthorized", "invalid API token"))
    }

    pub async fn authenticate_bearer(&self, header: Option<&str>) -> Result<Caller, Fault> {
        self.authenticate(header.and_then(|h| h.strip_prefix("Bearer ")).unwrap_or(""))
            .await
    }

    pub fn names_for(&self, caller: &Caller) -> Vec<&'static str> {
        let mut names = self.registry.names_for(caller);
        if matches!(caller, Caller::Machine) {
            names.extend(["system.enqueue", "system.job"]);
        }
        names.sort();
        names
    }

    pub async fn invoke(&self, name: &str, payload: Value) -> Result<Value, Fault> {
        self.invoke_as(&Caller::Machine, name, payload).await
    }

    pub async fn invoke_as(
        &self,
        caller: &Caller,
        name: &str,
        payload: Value,
    ) -> Result<Value, Fault> {
        if self.cancellation.is_cancelled() {
            return Err(Fault::new("busy", "host is stopping"));
        }
        let operation = async {
            match name {
                "system.enqueue" | "system.job" => {
                    if !matches!(caller, Caller::Machine) {
                        return Err(Fault::new(
                            "forbidden",
                            "system operations require machine credentials",
                        ));
                    }
                    if name == "system.enqueue" {
                        let request: EnqueueRequest = decode(payload)?;
                        required(&[&request.operation, &request.payload_json])?;
                        if !self.registry.contains(&request.operation) {
                            return Err(Fault::new("not_found", "unknown operation"));
                        }
                        let value = serde_json::from_str(&request.payload_json)
                            .map_err(|e| Fault::invalid(e.to_string()))?;
                        encode(EnqueueResult {
                            job_id: self.queue.enqueue(request.operation, value).await?,
                        })
                    } else {
                        let request: JobRequest = decode(payload)?;
                        required(&[&request.job_id])?;
                        encode(self.queue.get(&request.job_id).await?)
                    }
                }
                _ => {
                    self.registry
                        .invoke_as(name, payload, caller, self.database.as_ref())
                        .await
                }
            }
        };
        tokio::time::timeout(
            Duration::from_secs(self.config.server.operation_timeout_seconds),
            operation,
        )
        .await
        .unwrap_or_else(|_| Err(Fault::new("timeout", "operation timed out")))
    }
}
