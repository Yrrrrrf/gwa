use super::error::Fault;
use serde::Deserialize;
use std::{net::SocketAddr, path::PathBuf};
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub server: Server,
    pub worker: Worker,
    pub auth: Auth,
    pub services: Services,
    pub profile: Profile,
    #[serde(default)]
    pub database: Option<Database>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Database {
    pub url: String,
    pub namespace: String,
    pub database: String,
    pub access: String,
    pub user: String,
    pub password_env: String,
    pub signup_fields: Vec<String>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Server {
    pub http_bind: SocketAddr,
    pub grpc_bind: SocketAddr,
    // Set by scripts/_shared.just in the runtime file: prod from src/deploy.toml, dev from the server's own address;
    // missing means invalid for public_origin, and "loopback only" for CORS in dev.
    #[serde(default)]
    pub public_origin: String,
    #[serde(default)]
    pub public_api_prefix: String,
    #[serde(default)]
    pub cors_origins: Vec<String>,
    #[serde(default)]
    pub allow_webview_origins: bool,
    pub max_body_bytes: usize,
    pub operation_timeout_seconds: u64,
    pub shutdown_timeout_seconds: u64,
    pub artifacts_dir: PathBuf,
}
impl Server {
    pub fn public_api_base(&self) -> String {
        format!("{}{}", self.public_origin, self.public_api_prefix)
    }
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Worker {
    pub capacity: usize,
    pub retained_jobs: usize,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Auth {
    pub token_env: String,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Services {
    pub notify: Notify,
    pub report: Report,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Notify {
    pub enabled: bool,
    pub provider: String,
    pub webhook_url: String,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    pub enabled: bool,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub name: String,
    pub log_format: String,
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1")
}

/// Dev origins: this machine, or a device on the local network (a phone at 192.168.x.x).
fn is_dev_host(host: &str) -> bool {
    is_loopback_host(host)
        || host
            .parse::<std::net::Ipv4Addr>()
            .is_ok_and(|ip| ip.is_private())
}

fn validate_origin(raw: &str, prod: bool) -> Result<(), Fault> {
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

fn is_identifier(value: &str) -> bool {
    let mut chars = value.chars();
    chars
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic() || first == '_')
        && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

fn validate_path_prefix(raw: &str) -> Result<(), Fault> {
    if raw.is_empty() {
        return Ok(());
    }
    if !raw.starts_with('/')
        || raw.ends_with('/')
        || raw.contains(['?', '#', ' ', '\t', '\n', '\r'])
    {
        return Err(Fault::invalid("invalid public_api_prefix"));
    }
    Ok(())
}

impl Config {
    pub fn load(path: &str) -> Result<Self, Fault> {
        let text = std::fs::read_to_string(path).map_err(Fault::internal)?;
        let mut config: Self = toml::from_str(&text)
            .map_err(|error| Fault::invalid(format!("server.toml: {error}")))?;
        let mut seen = Vec::with_capacity(config.server.cors_origins.len());
        for origin in config.server.cors_origins.drain(..) {
            if !seen.contains(&origin) {
                seen.push(origin);
            }
        }
        config.server.cors_origins = seen;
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
        validate_origin(&self.server.public_origin, prod)?;
        validate_path_prefix(&self.server.public_api_prefix)?;
        // Dev allows any loopback origin (allows_origin), so its list may be empty.
        if prod && self.server.cors_origins.is_empty() {
            return Err(Fault::invalid(
                "production requires at least one CORS origin",
            ));
        }
        for origin in &self.server.cors_origins {
            validate_origin(origin, prod)?;
        }
        if let Some(db) = &self.database {
            let url =
                reqwest::Url::parse(&db.url).map_err(|_| Fault::invalid("invalid database URL"))?;
            if !["http", "https"].contains(&url.scheme()) || url.host_str().is_none() {
                return Err(Fault::invalid("database URL requires http or https host"));
            }
            for id in [&db.namespace, &db.database, &db.access, &db.user] {
                if !is_identifier(id) {
                    return Err(Fault::invalid("invalid database identifier"));
                }
            }
            if db.password_env.trim().is_empty() {
                return Err(Fault::invalid("database password_env required"));
            }
            for field in &db.signup_fields {
                if !is_identifier(field)
                    || matches!(
                        field.to_ascii_lowercase().as_str(),
                        "ns" | "db" | "ac" | "sc" | "user" | "pass" | "password" | "email"
                    )
                {
                    return Err(Fault::invalid("invalid database signup_fields entry"));
                }
            }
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
        if self.server.allow_webview_origins
            && matches!(
                trimmed,
                "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
            )
        {
            return true;
        }
        if self.profile.name == "dev"
            && let Ok(url) = reqwest::Url::parse(trimmed)
            && url.scheme() == "http"
            && url.path() == "/"
            && url.query().is_none()
            && url.host_str().is_some_and(is_dev_host)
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
        assert!(c.allows_origin("http://192.168.1.20:5173"));
        assert!(c.allows_origin("http://10.0.0.7:5173"));
        assert!(!c.allows_origin("http://8.8.8.8:5173"));
        assert!(!c.allows_origin("http://172.32.0.1:5173"));
        assert!(c.server.cors_origins.is_empty());
        assert!(!c.allows_origin("https://evil.example"));
        assert!(!c.allows_origin("tauri://localhost"));
        c.server.public_origin = String::new();
        assert!(c.validate().is_err());
        c.server.public_origin = "http://127.0.0.1:8080".into();
        c.services.notify.enabled = false;
        c.services.report.enabled = false;
        assert!(crate::service::registry(&c).unwrap().names().is_empty());
        c.worker.capacity = 0;
        assert!(c.validate().is_err());
        c.worker.capacity = 32;
        c.profile.name = "test".into();
        assert!(c.validate().is_err());
    }
    #[test]
    fn unknown_or_missing_settings_name_the_key() {
        let error = |text: &str| toml::from_str::<Worker>(text).err().unwrap().to_string();
        assert!(error("capacity = 1\nretained_jobs = 1\ncapcity = 2").contains("capcity"));
        assert!(error("capacity = 1").contains("retained_jobs"));
    }
}

#[cfg(test)]
pub fn fixture() -> Config {
    toml::from_str(
        r#"
[server]
http_bind = "0.0.0.0:8080"
grpc_bind = "0.0.0.0:50051"
public_origin = "http://127.0.0.1:8080"
artifacts_dir = "/artifacts"
max_body_bytes = 65536
operation_timeout_seconds = 10
shutdown_timeout_seconds = 15
[worker]
capacity = 32
retained_jobs = 256
[auth]
token_env = "GWA_API_TOKEN"
[services.notify]
enabled = true
provider = "file"
webhook_url = ""
[services.report]
enabled = true
[profile]
name = "dev"
log_format = "pretty"
"#,
    )
    .unwrap()
}
#[cfg(test)]
mod production_tests {
    use super::*;
    fn prod_fixture() -> Config {
        let mut config = fixture();
        config.profile.name = "prod".into();
        config.profile.log_format = "json".into();
        // Reserved example domain (RFC 2606): the real origins live in src/deploy.toml.
        config.server.public_origin = "https://api.example.com".into();
        config.server.cors_origins = vec!["https://app.example.com".into()];
        config
    }
    #[test]
    fn production_token_and_provider_constraints() {
        let mut config = prod_fixture();
        assert!(config.validate().is_ok());
        assert!(config.allows_origin("https://app.example.com"));
        assert!(!config.allows_origin("tauri://localhost"));
        assert!(!config.allows_origin("http://localhost:5173"));
        assert!(!config.allows_origin("http://192.168.1.20:5173"));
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
        config.server.public_origin = "http://api.example.com".into();
        assert!(config.validate().is_err());
        config.server.public_origin = "https://localhost:8080".into();
        assert!(config.validate().is_err());
        config.server.public_origin = "https://api.example.com".into();
        config.server.cors_origins = vec!["*".into()];
        assert!(config.validate().is_err());
        config.server.cors_origins = vec!["http://localhost:5173".into()];
        assert!(config.validate().is_err());
        config.server.cors_origins = vec!["tauri://localhost".into()];
        assert!(config.validate().is_err());
        config.server.cors_origins = vec![];
        assert!(config.validate().is_err());

        // Scoped native WebView allowlist permits Tauri origins without weakening HTTPS website CORS.
        let mut native_prod = prod_fixture();
        native_prod.server.allow_webview_origins = true;
        assert!(native_prod.validate().is_ok());
        assert!(native_prod.allows_origin("tauri://localhost"));
        assert!(native_prod.allows_origin("http://tauri.localhost"));
        assert!(native_prod.allows_origin("https://tauri.localhost"));
        assert!(!native_prod.allows_origin("http://localhost:5173"));
        assert!(!native_prod.allows_origin("https://evil.example"));
    }
}
