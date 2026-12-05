//! Small reusable components. App screens supply their layout and metadata.

use gpui::{
    App, ClickEvent, FontWeight, IntoElement, RenderOnce, SharedString, Svg, Window, div,
    prelude::*, relative, rgb, svg, transparent_black,
};
use gwa_core::{text, theme};

use crate::{
    CounterState,
    assets::{DASHBOARD, MARK},
    dp,
};

pub fn mark() -> Svg {
    svg()
        .path(MARK)
        .size(dp(56.))
        .flex_none()
        .text_color(rgb(theme::ACCENT))
}

pub fn dashboard_icon() -> Svg {
    svg()
        .path(DASHBOARD)
        .size(dp(20.))
        .flex_none()
        .text_color(rgb(theme::MUTED))
}

type ClickHandler = Box<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

/// A button, reachable with Tab and activated by click, Enter, or Space.
#[derive(IntoElement)]
pub struct Button {
    id: &'static str,
    label: SharedString,
    primary: bool,
    on_click: ClickHandler,
}

impl Button {
    pub fn new(
        id: &'static str,
        label: impl Into<SharedString>,
        on_click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        Self {
            id,
            label: label.into(),
            primary: false,
            on_click: Box::new(on_click),
        }
    }

    /// Filled with the accent color. Other buttons only fill on hover.
    pub fn primary(mut self) -> Self {
        self.primary = true;
        self
    }
}

impl RenderOnce for Button {
    fn render(self, _: &mut Window, _: &mut App) -> impl IntoElement {
        let id = self.id;
        let primary = self.primary;

        div()
            .id(id)
            .debug_selector(move || id.into())
            .tab_index(0)
            .flex()
            .items_center()
            .justify_center()
            .min_h(dp(36.))
            .px(dp(16.))
            .rounded(dp(8.))
            .border_2()
            .text_size(dp(14.))
            .font_weight(FontWeight::BOLD)
            .map(|button| {
                if primary {
                    button
                        .bg(rgb(theme::ACCENT))
                        .border_color(rgb(theme::ACCENT))
                        .text_color(rgb(theme::ON_ACCENT))
                        .hover(|style| style.bg(rgb(theme::ACCENT_HOVER)))
                } else {
                    button
                        .border_color(transparent_black())
                        .text_color(rgb(theme::TEXT))
                        .hover(|style| style.bg(rgb(theme::GHOST_HOVER)))
                }
            })
            .cursor_pointer()
            .focus_visible(|style| style.border_color(rgb(theme::TEXT)))
            .on_click(self.on_click)
            .child(self.label)
    }
}

#[derive(IntoElement)]
pub struct CounterPanel {
    counter: CounterState,
}

impl CounterPanel {
    pub fn new(counter: CounterState) -> Self {
        Self { counter }
    }
}

impl RenderOnce for CounterPanel {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let value = self.counter.value(cx);
        let increment = self.counter.clone();
        let reset = self.counter;

        div()
            .debug_selector(|| "counter-panel".into())
            .flex()
            .flex_col()
            .items_center()
            .gap(dp(16.))
            .min_w(dp(240.))
            .max_w_full()
            .p(dp(24.))
            .bg(rgb(theme::PANEL))
            .border_1()
            .border_color(rgb(theme::BORDER))
            .rounded(dp(16.))
            .child(
                div()
                    .debug_selector(move || format!("counter-value-{value}"))
                    .text_size(dp(48.))
                    .line_height(relative(1.2))
                    .font_weight(FontWeight::BOLD)
                    .child(value.to_string()),
            )
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .justify_center()
                    .gap(dp(8.))
                    .child(
                        Button::new("increment", text::INCREMENT, move |_, _, cx| {
                            increment.increment(cx)
                        })
                        .primary(),
                    )
                    .child(Button::new("reset", text::RESET, move |_, _, cx| {
                        reset.reset(cx)
                    })),
            )
    }
}
