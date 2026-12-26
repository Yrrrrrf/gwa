use super::operation::{Operation, decode};
use crate::shared::{
    database::{AuthScope, Caller, DatabaseClient},
    error::Fault,
};
use serde::Deserialize;
use serde_json::{Value, json};

const MAX_PAGE: u32 = 100;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, default)]
struct Page {
    limit: u32,
    start: u32,
}

impl Default for Page {
    fn default() -> Self {
        Self {
            limit: 50,
            start: 0,
        }
    }
}

#[derive(Default)]
pub struct List;

#[async_trait::async_trait]
impl Operation for List {
    fn name(&self) -> &'static str {
        "item.list"
    }

    fn auth_scope(&self) -> AuthScope {
        AuthScope::Authenticated
    }

    async fn execute(&self, _payload: Value) -> Result<Value, Fault> {
        Err(Fault::new("busy", "database is not configured"))
    }

    async fn execute_as(
        &self,
        payload: Value,
        caller: &Caller,
        database: Option<&DatabaseClient>,
    ) -> Result<Value, Fault> {
        let page: Page = if payload.is_null() {
            Page::default()
        } else {
            decode(payload)?
        };
        if !(1..=MAX_PAGE).contains(&page.limit) {
            return Err(Fault::invalid(format!("limit must be 1 to {MAX_PAGE}")));
        }
        let db = database.ok_or_else(|| Fault::new("busy", "database is not configured"))?;
        // Table permissions already hide other owners' items; the filter lets the index find them.
        let (filter, token) = match caller {
            Caller::Record { token, .. } => ("WHERE owner = $auth.id", Some(token.as_str())),
            Caller::Machine => ("", None),
        };
        let items = db
            .query_with(
                &format!(
                    "SELECT * FROM item {filter} ORDER BY created_at DESC, id DESC LIMIT $limit START $start;"
                ),
                json!({ "limit": page.limit, "start": page.start }),
                token,
            )
            .await?;
        Ok(json!({
            "items": if items.is_array() { items } else { json!([]) }
        }))
    }
}

#[derive(Default)]
pub struct Create;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateRequest {
    title: String,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    owner: Option<String>,
}

#[async_trait::async_trait]
impl Operation for Create {
    fn name(&self) -> &'static str {
        "item.create"
    }

    fn auth_scope(&self) -> AuthScope {
        AuthScope::Authenticated
    }

    async fn execute(&self, _payload: Value) -> Result<Value, Fault> {
        Err(Fault::new("busy", "database is not configured"))
    }

    async fn execute_as(
        &self,
        payload: Value,
        caller: &Caller,
        database: Option<&DatabaseClient>,
    ) -> Result<Value, Fault> {
        let req: CreateRequest = decode(payload)?;
        let title = req.title.trim();
        if title.is_empty() {
            return Err(Fault::invalid("title must be nonempty"));
        }
        let db = database.ok_or_else(|| Fault::new("busy", "database is not configured"))?;
        match caller {
            Caller::Record { token, .. } => {
                if req.owner.is_some() {
                    return Err(Fault::invalid("owner is derived from the record session"));
                }
                let created = db
                    .query_with(
                        "CREATE ONLY item SET owner = $auth.id, title = $title, note = $note ?? NONE;",
                        json!({
                            "title": title,
                            "note": req.note,
                        }),
                        Some(token),
                    )
                    .await?;
                Ok(json!({ "item": created }))
            }
            Caller::Machine => {
                let owner = req
                    .owner
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| Fault::invalid("machine item.create requires owner"))?;
                let created = db
                    .query(
                        "CREATE ONLY item SET owner = type::record($owner), title = $title, note = $note ?? NONE;",
                        json!({
                            "owner": owner,
                            "title": title,
                            "note": req.note,
                        }),
                    )
                    .await?;
                Ok(json!({ "item": created }))
            }
        }
    }
}
