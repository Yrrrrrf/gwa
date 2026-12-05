//! The app root owns the signal; descendants share its context handle.

use crate::core::Counter;
use dioxus::prelude::*;

#[derive(Clone, Copy)]
pub struct CounterState {
    counter: Signal<Counter>,
}

impl CounterState {
    pub fn value(self) -> u32 {
        self.counter.read().value()
    }

    pub fn increment(mut self) {
        self.counter.write().increment();
    }

    pub fn reset(mut self) {
        self.counter.write().reset();
    }
}

/// Call once, unconditionally, in the component that owns the shared state.
pub fn use_counter_provider() -> CounterState {
    let counter = use_signal(Counter::default);
    use_context_provider(|| CounterState { counter })
}
