use std::ops::Range;

use gpui::{
    App, ClickEvent, Context, ScrollStrategy, UniformListScrollHandle, Window, div, prelude::*,
    rgb, uniform_list,
};
use gwa_core::theme;
use gwa_ui::{Button, dp};

use crate::kit::{note, page, row};

const COUNT: usize = 10_000;

pub struct Page {
    scroll: UniformListScrollHandle,
}

impl Page {
    pub fn new() -> Self {
        Self {
            scroll: UniformListScrollHandle::new(),
        }
    }

    fn rows(
        &mut self,
        range: Range<usize>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Vec<gpui::AnyElement> {
        range
            .map(|index| {
                div()
                    .id(index)
                    .debug_selector(move || format!("row-{index}"))
                    .w_full()
                    .h(dp(32.))
                    .px(dp(12.))
                    .flex()
                    .items_center()
                    .when(index % 2 == 0, |row| row.bg(rgb(theme::PANEL)))
                    .hover(|style| style.bg(rgb(theme::GHOST_HOVER)))
                    .child(format!("Row {}", index + 1))
                    .into_any_element()
            })
            .collect()
    }
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let jump = |index: usize| {
            let scroll = self.scroll.clone();
            let view = cx.entity();
            move |_: &ClickEvent, _: &mut Window, cx: &mut App| {
                scroll.scroll_to_item(index, ScrollStrategy::Top);
                view.update(cx, |_, cx| cx.notify());
            }
        };

        page()
            .child(
                row()
                    .child(Button::new("first", "First", jump(0)))
                    .child(Button::new("middle", "Middle", jump(COUNT / 2)))
                    .child(Button::new("last", "Last", jump(COUNT - 1))),
            )
            .child(
                uniform_list("rows", COUNT, cx.processor(Self::rows))
                    .track_scroll(&self.scroll)
                    .w_full()
                    .h(dp(420.))
                    .border_1()
                    .border_color(rgb(theme::BORDER))
                    .rounded(dp(8.)),
            )
            .child(note("Only the visible rows are built."))
    }
}
