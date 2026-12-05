use std::time::Duration;

use gpui::{Context, Task, Window, div, prelude::*, relative, rgb};
use gwa_core::theme;
use gwa_ui::{Button, dp};

use crate::kit::{demo, note, page, row};

const STEP: Duration = Duration::from_millis(200);

#[derive(Default)]
pub struct Page {
    percent: u32,
    /// Dropping the task cancels it.
    task: Option<Task<()>>,
    primes: Option<usize>,
}

fn count_primes(limit: u32) -> usize {
    (2..limit)
        .filter(|n| (2..).take_while(|d| d * d <= *n).all(|d| n % d != 0))
        .count()
}

impl Page {
    fn start(&mut self, cx: &mut Context<Self>) {
        self.percent = 0;
        self.task = Some(cx.spawn(async move |this, cx| {
            for step in 1..=10 {
                cx.background_executor().timer(STEP).await;
                let updated = this.update(cx, |this, cx| {
                    this.percent = step * 10;
                    cx.notify();
                });
                if updated.is_err() {
                    break;
                }
            }
        }));
        cx.notify();
    }

    fn cancel(&mut self, cx: &mut Context<Self>) {
        self.task = None;
        cx.notify();
    }

    fn compute(&mut self, cx: &mut Context<Self>) {
        let work = cx.background_spawn(async { count_primes(200_000) });
        cx.spawn(async move |this, cx| {
            let primes = work.await;
            this.update(cx, |this, cx| {
                this.primes = Some(primes);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = cx.entity();
        let button = |id, label, action: fn(&mut Self, &mut Context<Self>)| {
            let view = view.clone();
            Button::new(id, label, move |_, _, cx| view.update(cx, action))
        };
        let percent = self.percent;
        let primes = self
            .primes
            .map_or("not computed".to_string(), |n| n.to_string());

        page()
            .child(
                demo("Timer on the main thread, cancellable")
                    .child(
                        row()
                            .child(button("start", "Start", Self::start).primary())
                            .child(button("cancel", "Cancel", Self::cancel)),
                    )
                    .child(
                        div()
                            .h(dp(10.))
                            .rounded_full()
                            .bg(rgb(theme::BORDER))
                            .child(
                                div()
                                    .h_full()
                                    .w(relative(percent as f32 / 100.))
                                    .rounded_full()
                                    .bg(rgb(theme::ACCENT)),
                            ),
                    )
                    .child(
                        div()
                            .debug_selector(move || format!("progress-{percent}"))
                            .child(format!("{percent}%")),
                    ),
            )
            .child(
                demo("CPU work on a background thread")
                    .child(row().child(button("compute", "Count primes", Self::compute)))
                    .child(note(format!("Primes below 200,000: {primes}"))),
            )
    }
}
