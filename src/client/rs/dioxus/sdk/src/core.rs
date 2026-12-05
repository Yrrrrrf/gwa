//! Domain behavior has no dependency on a renderer or Dioxus runtime.

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counter {
    value: u32,
}

impl Counter {
    pub fn value(self) -> u32 {
        self.value
    }

    pub fn increment(&mut self) {
        self.value = self.value.saturating_add(1);
    }

    pub fn reset(&mut self) {
        self.value = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::Counter;

    #[test]
    fn reset_returns_to_zero_after_updates() {
        let mut counter = Counter::default();
        counter.increment();
        counter.increment();
        assert_eq!(counter.value(), 2);
        counter.reset();
        assert_eq!(counter.value(), 0);
    }

    #[test]
    fn increment_does_not_wrap_at_the_limit() {
        let mut counter = Counter { value: u32::MAX };
        counter.increment();
        assert_eq!(counter.value(), u32::MAX);
    }
}
