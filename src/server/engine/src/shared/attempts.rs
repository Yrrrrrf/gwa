use super::error::Fault;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::{Semaphore, SemaphorePermit};

/// Wrong passwords accepted for one email within `WINDOW`.
const MAX_FAILURES: u32 = 10;
const WINDOW: Duration = Duration::from_secs(15 * 60);
/// Password hashes the database computes at the same time.
const MAX_CONCURRENT: usize = 4;
/// Emails remembered at once; the oldest is forgotten first.
const MAX_TRACKED: usize = 10_000;

/// Limits password guessing. It lives in memory: a restart clears it, and each engine counts alone.
/// It cannot limit by visitor, because behind the proxy every request has the same address.
pub struct Attempts {
    slots: Semaphore,
    failures: Mutex<HashMap<String, (Instant, u32)>>,
}

impl Default for Attempts {
    fn default() -> Self {
        Self {
            slots: Semaphore::new(MAX_CONCURRENT),
            failures: Mutex::default(),
        }
    }
}

impl Attempts {
    /// Waits for a free password-hash slot.
    pub async fn slot(&self, wait: Duration) -> Result<SemaphorePermit<'_>, Fault> {
        match tokio::time::timeout(wait, self.slots.acquire()).await {
            Ok(Ok(permit)) => Ok(permit),
            _ => Err(Fault::new("busy", "too many sign-ins in progress")),
        }
    }

    /// Counts the attempt before it runs, so parallel guesses cannot exceed the limit.
    pub fn begin(&self, email: &str) -> Result<(), Fault> {
        self.begin_at(email, Instant::now())
    }

    fn begin_at(&self, email: &str, now: Instant) -> Result<(), Fault> {
        let key = email.to_lowercase();
        let mut failures = self.failures.lock().expect("attempts lock");
        if !failures.contains_key(&key) && failures.len() >= MAX_TRACKED {
            failures.retain(|_, (start, _)| now.duration_since(*start) < WINDOW);
            if failures.len() >= MAX_TRACKED {
                let oldest = failures.iter().min_by_key(|(_, (start, _))| *start);
                if let Some(oldest) = oldest.map(|(key, _)| key.clone()) {
                    failures.remove(&oldest);
                }
            }
        }
        let entry = failures.entry(key).or_insert((now, 0));
        if now.duration_since(entry.0) >= WINDOW {
            *entry = (now, 0);
        }
        if entry.1 >= MAX_FAILURES {
            return Err(Fault::new(
                "limited",
                "too many failed sign-ins, try again later",
            ));
        }
        entry.1 += 1;
        Ok(())
    }

    /// Success clears the count; an unavailable database does not count as a wrong password.
    pub fn finish<T>(&self, email: &str, result: &Result<T, Fault>) {
        let key = email.to_lowercase();
        let mut failures = self.failures.lock().expect("attempts lock");
        match result {
            Ok(_) => {
                failures.remove(&key);
            }
            Err(fault) if matches!(fault.code, "busy" | "timeout") => {
                if let Some(entry) = failures.get_mut(&key) {
                    entry.1 = entry.1.saturating_sub(1);
                }
            }
            Err(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_failures_per_email_until_the_window_ends() {
        let attempts = Attempts::default();
        let now = Instant::now();
        for _ in 0..MAX_FAILURES {
            attempts.begin_at("a@b.test", now).unwrap();
        }
        assert_eq!(
            attempts.begin_at("A@B.test", now).unwrap_err().code,
            "limited"
        );
        assert!(attempts.begin_at("other@b.test", now).is_ok());
        assert!(attempts.begin_at("a@b.test", now + WINDOW).is_ok());
    }

    #[test]
    fn success_clears_and_an_outage_does_not_count() {
        let attempts = Attempts::default();
        for _ in 0..MAX_FAILURES * 2 {
            attempts.begin("a@b.test").unwrap();
            attempts.finish::<()>("a@b.test", &Err(Fault::new("busy", "down")));
        }
        for _ in 0..MAX_FAILURES {
            attempts.begin("a@b.test").unwrap();
        }
        attempts.finish("a@b.test", &Ok(()));
        assert!(attempts.begin("a@b.test").is_ok());
    }

    #[test]
    fn memory_is_bounded() {
        let attempts = Attempts::default();
        let now = Instant::now();
        for index in 0..MAX_TRACKED + 5 {
            attempts
                .begin_at(&format!("{index}@b.test"), now + Duration::from_millis(1))
                .unwrap();
        }
        assert_eq!(attempts.failures.lock().unwrap().len(), MAX_TRACKED);
    }

    #[tokio::test]
    async fn slots_are_limited() {
        let attempts = Attempts::default();
        let wait = Duration::from_millis(5);
        let mut held = Vec::new();
        for _ in 0..MAX_CONCURRENT {
            held.push(attempts.slot(wait).await.unwrap());
        }
        assert_eq!(attempts.slot(wait).await.err().unwrap().code, "busy");
        held.pop();
        assert!(attempts.slot(wait).await.is_ok());
    }
}
