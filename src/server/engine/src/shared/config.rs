use super::error::Fault;
use serde::Deserialize;
use std::{net::SocketAddr, path::PathBuf};
#[derive(Clone, Deserialize)]
pub struct Config {
    pub server: Server,
    pub worker: Worker,
    pub auth: Auth,
    pub services: Services,
    pub profile: Profile,
}
#[derive(Clone, Deserialize)]
pub struct Server {
    pub http_bind: SocketAddr,
    pub grpc_bind: SocketAddr,
    pub public_origin: String,
    pub cors_origins: Vec<String>,
    pub max_body_bytes: usize,
    pub operation_timeout_seconds: u64,
    pub shutdown_timeout_seconds: u64,
    pub artifacts_dir: PathBuf,
}
#[derive(Clone, Deserialize)]
pub struct Worker {
    pub capacity: usize,
    pub retained_jobs: usize,
}
#[derive(Clone, Deserialize)]
pub struct Auth {
    pub token_env: String,
}
#[derive(Clone, Deserialize)]
pub struct Services {
    pub notify: Notify,
    pub report: Report,
}
#[derive(Clone, Deserialize)]
pub struct Notify {
    pub enabled: bool,
    pub provider: String,
    pub webhook_url: String,
}
#[derive(Clone, Deserialize)]
pub struct Report {
    pub enabled: bool,
}
#[derive(Clone, Deserialize)]
pub struct Profile {
    pub name: String,
    pub log_format: String,
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1")
}

fn is_tauri_origin(url: &reqwest::Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost") && url.port().is_none(),
        "http" | "https" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
        _ => false,
    }
}

fn validate_origin(raw: &str, prod: bool, allow_tauri: bool) -> Result<(), Fault> {
    if raw.trim().is_empty() || raw != raw.trim() || raw.ends_with('/') || raw == "*" {
        return Err(Fault::invalid("invalid origin format"));
    }
    let url = reqwest::Url::parse(raw).map_err(|_| Fault::invalid("invalid origin URL"))?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "" | "/")
    {
        return Err(Fault::invalid(
            "origin must not contain path, query, or credentials",
        ));
    }
    if allow_tauri && is_tauri_origin(&url) {
        return Ok(());
    }
    if !["http", "https"].contains(&url.scheme()) {
        return Err(Fault::invalid("origin must use http or https"));
    }
    let host = url
        .host_str()
        .ok_or_else(|| Fault::invalid("origin requires host"))?;
    if prod && (url.scheme() != "https" || is_loopback_host(host)) {
        return Err(Fault::invalid(
            "production origin requires non-loopback HTTPS",
        ));
    }
    Ok(())
}

impl Config {
    pub fn load(path: &str) -> Result<Self, Fault> {
        let text = std::fs::read_to_string(path).map_err(Fault::internal)?;
        let config: Self = toml::from_str(&text).map_err(Fault::internal)?;
        config.validate()?;
        Ok(config)
    }
    pub fn validate(&self) -> Result<(), Fault> {
        if !["dev", "prod"].contains(&self.profile.name.as_str()) {
            return Err(Fault::invalid("profile must be dev or prod"));
        }
        if !["pretty", "json"].contains(&self.profile.log_format.as_str()) {
            return Err(Fault::invalid("unknown log format"));
        }
        if self.server.http_bind == self.server.grpc_bind
            || self.server.http_bind.port() == 0
            || self.server.grpc_bind.port() == 0
        {
            return Err(Fault::invalid("distinct nonzero listener ports required"));
        }
        let prod = self.profile.name == "prod";
        validate_origin(&self.server.public_origin, prod, false)?;
        if self.server.cors_origins.is_empty() {
            return Err(Fault::invalid("at least one CORS origin is required"));
        }
        for origin in &self.server.cors_origins {
            validate_origin(origin, prod, true)?;
        }
        if self.server.max_body_bytes == 0
            || self.server.operation_timeout_seconds == 0
            || self.server.shutdown_timeout_seconds == 0
            || self.worker.capacity == 0
            || self.worker.retained_jobs < self.worker.capacity
        {
            return Err(Fault::invalid("invalid limits"));
        }
        if !self.server.artifacts_dir.is_absolute() {
            return Err(Fault::invalid("artifact path must be absolute"));
        }
        if self.auth.token_env.is_empty() {
            return Err(Fault::invalid("token environment name required"));
        }
        if !["file", "webhook"].contains(&self.services.notify.provider.as_str()) {
            return Err(Fault::invalid("unknown notify provider"));
        }
        if self.services.notify.provider == "webhook" {
            let url = reqwest::Url::parse(&self.services.notify.webhook_url)
                .map_err(|_| Fault::invalid("invalid webhook URL"))?;
            if !["http", "https"].contains(&url.scheme()) || (prod && url.scheme() != "https") {
                return Err(Fault::invalid("production webhook requires HTTPS"));
            }
        }
        Ok(())
    }
    pub fn allows_origin(&self, origin: &str) -> bool {
        let trimmed = origin.trim_end_matches('/');
        if self.server.cors_origins.iter().any(|o| o == trimmed) {
            return true;
        }
        if self.profile.name == "dev"
            && let Ok(url) = reqwest::Url::parse(trimmed)
            && url.scheme() == "http"
            && url.path() == "/"
            && url.query().is_none()
            && url.host_str().is_some_and(is_loopback_host)
        {
            return true;
        }
        false
    }
    pub fn token(&self) -> Result<String, Fault> {
        let token = std::env::var(&self.auth.token_env)
            .map_err(|_| Fault::invalid("configured API token is missing"))?;
        self.validate_token(&token)?;
        Ok(token)
    }
    fn validate_token(&self, token: &str) -> Result<(), Fault> {
        if token.trim().is_empty()
            || token.contains(['\n', '\r'])
            || (self.profile.name == "prod" && token.len() < 24)
        {
            return Err(Fault::invalid("invalid API token"));
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_profile_and_limits() {
        let mut c = fixture();
        assert!(c.validate().is_ok());
        assert!(c.allows_origin("http://localhost:5173"));
        assert!(c.allows_origin("http://127.0.0.1:49152"));
        assert!(c.allows_origin("tauri://localhost"));
        assert!(!c.allows_origin("https://evil.example"));
        c.services.notify.enabled = false;
        c.services.report.enabled = false;
        assert!(crate::service::registry(&c).unwrap().names().is_empty());
        c.worker.capacity = 0;
        assert!(c.validate().is_err());
        c.worker.capacity = 32;
        c.profile.name = "test".into();
        assert!(c.validate().is_err());
    }
}

#[cfg(test)]
pub fn fixture() -> Config {
    let text = format!(
        "{}\n{}\n{}",
        include_str!("../../../config/server.toml"),
        include_str!("../../../config/services.toml"),
        include_str!("../../../config/profiles/dev.toml")
    );
    toml::from_str(&text).unwrap()
}
#[cfg(test)]
mod production_tests {
    use super::*;
    fn prod_fixture() -> Config {
        let mut config = fixture();
        config.profile.name = "prod".into();
        config.profile.log_format = "json".into();
        config.server.public_origin = "https://gwa-api.yrrrrrf.dev".into();
        config.server.cors_origins = vec![
            "https://gwa.yrrrrrf.dev".into(),
            "https://gwa-vision.yrrrrrf.dev".into(),
            "tauri://localhost".into(),
            "http://tauri.localhost".into(),
            "https://tauri.localhost".into(),
        ];
        config
    }
    #[test]
    fn production_token_and_provider_constraints() {
        let mut config = prod_fixture();
        assert!(config.validate().is_ok());
        assert!(config.allows_origin("https://gwa.yrrrrrf.dev"));
        assert!(config.allows_origin("tauri://localhost"));
        assert!(!config.allows_origin("http://localhost:5173"));
        assert!(config.validate_token("").is_err());
        assert!(config.validate_token("too-short").is_err());
        assert!(
            config
                .validate_token("explicit-production-token-123")
                .is_ok()
        );
        config.services.notify.provider = "unknown".into();
        assert!(config.validate().is_err());
        config.services.notify.provider = "webhook".into();
        config.services.notify.webhook_url = "http://example.test".into();
        assert!(config.validate().is_err());
    }
    #[test]
    fn production_origin_and_cors_constraints() {
        let mut config = prod_fixture();
        config.server.public_origin = "http://gwa-api.yrrrrrf.dev".into();
        assert!(config.validate().is_err());
        config.server.public_origin = "https://localhost:8080".into();
        assert!(config.validate().is_err());
        config.server.public_origin = "https://gwa-api.yrrrrrf.dev".into();
        config.server.cors_origins = vec!["*".into()];
        assert!(config.validate().is_err());
        config.server.cors_origins = vec!["http://localhost:5173".into()];
        assert!(config.validate().is_err());
    }
}
