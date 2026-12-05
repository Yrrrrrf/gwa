use gpui::{AnyView, App, Context, SharedString, Window, div, prelude::*, rgb};
use gwa_core::theme;
use gwa_ui::{Button, dp};

use crate::kit::{demo, note, page, row};

struct Tooltip(SharedString);

impl Render for Tooltip {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .px(dp(8.))
            .py(dp(4.))
            .rounded(dp(6.))
            .bg(rgb(theme::TEXT))
            .text_color(rgb(theme::BACKGROUND))
            .text_size(dp(12.))
            .font_family(theme::FONT_FAMILY)
            .child(self.0.clone())
    }
}

fn tooltip(text: &'static str) -> impl Fn(&mut Window, &mut App) -> AnyView {
    move |_, cx| cx.new(|_| Tooltip(text.into())).into()
}

#[derive(Default)]
pub struct Page {
    count: usize,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = cx.entity();
        let add = move |amount: usize| {
            let view = view.clone();
            move |_: &gpui::ClickEvent, _: &mut Window, cx: &mut App| {
                view.update(cx, |this, cx| {
                    this.count += amount;
                    cx.notify();
                });
            }
        };
        let chip = |id: &'static str, label: &'static str| {
            div()
                .id(id)
                .px(dp(12.))
                .py(dp(8.))
                .rounded(dp(8.))
                .border_1()
                .border_color(rgb(theme::BORDER))
                .bg(rgb(theme::BACKGROUND))
                .cursor_pointer()
                .child(label)
        };

        page()
            .child(
                demo("Click, or Tab to one and press Enter / Space")
                    .child(
                        row()
                            .child(Button::new("add-one", "Add 1", add(1)).primary())
                            .child(Button::new("add-ten", "Add 10", add(10))),
                    )
                    .child(
                        div()
                            .debug_selector({
                                let count = self.count;
                                move || format!("total-{count}")
                            })
                            .child(format!("Total: {}", self.count)),
                    ),
            )
            .child(
                demo("hover / active / tooltip").child(
                    row()
                        .child(
                            chip("hover", "Hover me")
                                .hover(|style| style.bg(rgb(theme::GHOST_HOVER))),
                        )
                        .child(chip("press", "Press me").active(|style| {
                            style
                                .bg(rgb(theme::ACCENT))
                                .text_color(rgb(theme::ON_ACCENT))
                        }))
                        .child(chip("hint", "Rest on me").tooltip(tooltip("A GPUI tooltip"))),
                ),
            )
            .child(
                demo("group_hover: hovering the card styles its child").child(
                    div()
                        .group("card")
                        .p(dp(16.))
                        .rounded(dp(8.))
                        .bg(rgb(theme::BACKGROUND))
                        .child(
                            div()
                                .text_color(rgb(theme::MUTED))
                                .group_hover("card", |style| style.text_color(rgb(theme::ACCENT)))
                                .child("I light up with my parent"),
                        ),
                ),
            )
            .child(note(
                "There is no built-in button widget: this one lives in sdk/ui.",
            ))
    }
}
