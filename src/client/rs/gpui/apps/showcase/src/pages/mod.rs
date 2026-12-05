//! One module per channel.

mod boxes;
mod buttons;
pub mod chat;
mod drag_drop;
mod graphics;
mod motion;
mod overlays;
mod rows;
mod system;
mod tasks;
mod text;

use gpui::{AnyView, App, AppContext, Window};

/// Same order as `CHANNELS`.
pub fn build(window: &mut Window, cx: &mut App) -> Vec<AnyView> {
    vec![
        cx.new(|_| text::Page::default()).into(),
        cx.new(|_| boxes::Page).into(),
        cx.new(|_| graphics::Page::new()).into(),
        cx.new(|_| motion::Page).into(),
        cx.new(|_| buttons::Page::default()).into(),
        cx.new(|_| drag_drop::Page::new()).into(),
        cx.new(|cx| chat::Page::new(window, cx)).into(),
        cx.new(|_| rows::Page::new()).into(),
        cx.new(|_| tasks::Page::default()).into(),
        cx.new(|_| overlays::Page::default()).into(),
        cx.new(|_| system::Page::new()).into(),
    ]
}
