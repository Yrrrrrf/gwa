//! Showcase-only helpers shared by the pages.

use gpui::{Div, FontWeight, SharedString, div, prelude::*, rgb};
use gwa_core::theme;
use gwa_ui::dp;

/// The column every page puts its demos in.
pub fn page() -> Div {
    div().flex().flex_col().gap(dp(16.)).w_full()
}

/// A titled card around one demo.
pub fn demo(title: &'static str) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(dp(12.))
        .p(dp(16.))
        .bg(rgb(theme::PANEL))
        .border_1()
        .border_color(rgb(theme::BORDER))
        .rounded(dp(12.))
        .child(
            div()
                .text_size(dp(13.))
                .font_weight(FontWeight::BOLD)
                .text_color(rgb(theme::MUTED))
                .child(title),
        )
}

pub fn row() -> Div {
    div().flex().flex_wrap().items_center().gap(dp(8.))
}

pub fn note(text: impl Into<SharedString>) -> Div {
    div()
        .text_size(dp(13.))
        .text_color(rgb(theme::MUTED))
        .child(text.into())
}
