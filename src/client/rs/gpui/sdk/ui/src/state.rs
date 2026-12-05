//! The app view owns one handle; components receive clones of it.

use gpui::{App, AppContext, Entity};
use gwa_core::counter::Counter;

#[derive(Clone)]
pub struct CounterState {
    counter: Entity<Counter>,
}

impl CounterState {
    pub fn new(cx: &mut App) -> Self {
        Self {
            counter: cx.new(|_| Counter::default()),
        }
    }

    /// Reading during a render subscribes that window to later changes.
    pub fn value(&self, cx: &App) -> u32 {
        self.counter.read(cx).value()
    }

    pub fn increment(&self, cx: &mut App) {
        self.counter.update(cx, |counter, cx| {
            counter.increment();
            cx.notify();
        });
    }

    pub fn reset(&self, cx: &mut App) {
        self.counter.update(cx, |counter, cx| {
            counter.reset();
            cx.notify();
        });
    }
}
