use gpui::{Context, FontWeight, SharedString, Window, div, prelude::*, rgb};
use gwa_core::theme;
use gwa_ui::dp;

use crate::kit::{note, page};

const COLUMNS: [(&str, &str); 2] = [("todo", "To do"), ("done", "Done")];
const CARDS: [&str; 3] = ["Draw a box", "Handle a click", "Ship it"];

/// The drag payload. Drop targets match on this type.
#[derive(Clone, Copy)]
struct Card(usize);

/// The view that follows the pointer.
struct Ghost(SharedString);

impl Render for Ghost {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .px(dp(12.))
            .py(dp(8.))
            .rounded(dp(8.))
            .bg(rgb(theme::ACCENT))
            .text_color(rgb(theme::ON_ACCENT))
            .font_family(theme::FONT_FAMILY)
            .child(self.0.clone())
    }
}

pub struct Page {
    /// The column of each card in `CARDS`.
    column: [usize; 3],
}

impl Page {
    pub fn new() -> Self {
        Self { column: [0; 3] }
    }
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let columns = COLUMNS
            .into_iter()
            .enumerate()
            .map(|(column, (id, title))| {
                let cards = (0..CARDS.len())
                    .filter(|card| self.column[*card] == column)
                    .map(|card| {
                        div()
                            .id(("card", card))
                            .debug_selector(move || format!("card-{card}-in-{id}"))
                            .px(dp(12.))
                            .py(dp(8.))
                            .rounded(dp(8.))
                            .bg(rgb(theme::BACKGROUND))
                            .border_1()
                            .border_color(rgb(theme::BORDER))
                            .cursor_grab()
                            .on_drag(Card(card), |card, _, _, cx| {
                                cx.new(|_| Ghost(CARDS[card.0].into()))
                            })
                            .child(CARDS[card])
                    });

                div()
                    .id(id)
                    .debug_selector(move || id.into())
                    .flex()
                    .flex_col()
                    .flex_1()
                    .gap(dp(8.))
                    .min_h(dp(220.))
                    .p(dp(12.))
                    .rounded(dp(12.))
                    .bg(rgb(theme::PANEL))
                    .border_2()
                    .border_color(rgb(theme::BORDER))
                    .drag_over::<Card>(|style, _, _, _| style.border_color(rgb(theme::ACCENT)))
                    .on_drop(cx.listener(move |this, card: &Card, _, cx| {
                        this.column[card.0] = column;
                        cx.notify();
                    }))
                    .child(div().font_weight(FontWeight::BOLD).child(title))
                    .children(cards)
            });

        page()
            .child(div().flex().gap(dp(16.)).children(columns))
            .child(note("Drag a card onto the other column."))
    }
}
