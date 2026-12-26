use super::operation::Operation;
use crate::shared::{
    database::{AuthScope, Caller, DatabaseClient},
    error::Fault,
};
use serde_json::Value;
use std::{collections::BTreeMap, sync::Arc};

#[derive(Default)]
pub struct Registry {
    entries: BTreeMap<&'static str, Arc<dyn Operation>>,
}

impl Registry {
    pub fn register(&mut self, operation: impl Operation + 'static) -> Result<(), Fault> {
        let name = operation.name();
        if name.starts_with("system.") || self.entries.contains_key(name) {
            return Err(Fault::invalid(format!(
                "duplicate or reserved operation: {name}"
            )));
        }
        self.entries.insert(name, Arc::new(operation));
        Ok(())
    }

    pub fn names(&self) -> Vec<&'static str> {
        self.entries.keys().copied().collect()
    }

    pub fn names_for(&self, caller: &Caller) -> Vec<&'static str> {
        self.entries
            .iter()
            .filter_map(|(&name, op)| {
                let allowed = match caller {
                    Caller::Machine => true,
                    Caller::Record { .. } => op.auth_scope() == AuthScope::Authenticated,
                };
                allowed.then_some(name)
            })
            .collect()
    }

    pub fn contains(&self, name: &str) -> bool {
        self.entries.contains_key(name)
    }

    pub async fn invoke(&self, name: &str, value: Value) -> Result<Value, Fault> {
        self.invoke_as(name, value, &Caller::Machine, None).await
    }

    pub async fn invoke_as(
        &self,
        name: &str,
        value: Value,
        caller: &Caller,
        database: Option<&DatabaseClient>,
    ) -> Result<Value, Fault> {
        let operation = self
            .entries
            .get(name)
            .ok_or_else(|| Fault::new("not_found", "unknown operation"))?;
        if matches!(caller, Caller::Record { .. })
            && operation.auth_scope() == AuthScope::MachineOnly
        {
            return Err(Fault::new(
                "forbidden",
                "operation requires machine credentials",
            ));
        }
        operation.execute_as(value, caller, database).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Echo;
    #[async_trait::async_trait]
    impl Operation for Echo {
        fn name(&self) -> &'static str {
            "echo"
        }
        async fn execute(&self, v: Value) -> Result<Value, Fault> {
            Ok(v)
        }
    }
    #[tokio::test]
    async fn duplicate_and_unknown() {
        let mut r = Registry::default();
        r.register(Echo).unwrap();
        assert!(r.register(Echo).is_err());
        assert_eq!(
            r.invoke("missing", Value::Null).await.unwrap_err().code,
            "not_found"
        );
        let record_caller = Caller::Record {
            actor: "account:a".into(),
            token: "jwt".into(),
        };
        assert_eq!(
            r.invoke_as("echo", Value::Null, &record_caller, None)
                .await
                .unwrap_err()
                .code,
            "forbidden"
        );
    }
}
